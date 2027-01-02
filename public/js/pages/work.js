/**
 * 对话式创作台（#/work/:id）——里程碑 4。
 * 顶部：作品名 / 写作模式（原创参照|同人续写·改写）/ 创作节奏（人机协作|全自动连写）分段保存 / 返回 / 导出（TXT、MD、MD+图片 ZIP、EPUB）/ 删除作品。
 * 三栏：左侧章节目录（按卷，状态/字数，可收起）；中间对话式创作（消息流、草稿卡、快捷指令、输入框、生成中提示、错误重试）或章节阅读/编辑视图；
 *       右侧 tabs：人物图鉴（详情、形象图生成/上传）/ 大纲（查看、编辑、确认、生成）/ 故事圣经（人物/世界/伏笔/时间线编辑、根据最新章节更新）。
 * 章节：阅读（渲染插图）、在线编辑（段落 textarea + 图片块：图注/宽度/上移下移/删除，选段后插入图片）、保存生成版本、版本历史并排对比/恢复、
 *       一致性自检 + 按建议修订、生成/续写/重写/扩写/润色、导出本章 TXT。
 * 所有数据走真实 /api/v1 接口；无 mock 数据；无内联脚本/样式（CSP 兼容）。
 */
import * as api from '../api.js';
import * as store from '../store.js';
import { navigate } from '../router.js';
import {
  icon, esc, fmtNum, fmtDateTime, timeAgo, toast, errorText, confirmDialog, openModal, closeModal, emptyState,
  setProgressWidth, stageLabel, isModelConfigError, $$,
} from '../ui.js';
import { openImagePicker } from '../imagePicker.js';
import { deleteProjectFlow } from '../deleteFlow.js';
import { parseBlocks, serializeBlocks, parseImageLine, formatMarker, plainTextOf, renderProjectContentHtml } from '../content.js';
import { downloadWithAuth } from '../download.js';

const MODE_LABEL = { original: '原创参照', fanfic: '同人续写·改写' };
const PACING_LABEL = { collab: '人机协作', auto: '全自动连写' };
const WRITE_LABEL = { original: '原创参照：借参考书的文风与情节描写方式，写一个全新的故事（不沿用原书人物与世界观）。', fanfic: '同人续写·改写：沿用来源原书的人物设定与世界观，续写或改写故事。' };
const PACE_LABEL = { collab: '人机协作：确认大纲后，在对话里逐章指挥 AI 写作/改写，每一步都由你掌握。', auto: '全自动连写：确认大纲后，可一键让 AI 按大纲连续写作，并自动维护故事圣经与一致性自检。' };
const STATUS_LABEL = { pending: '待写', draft: '草稿', done: '已写' };
const ACTION_LABEL = { generate: '生成', continue: '续写', rewrite: '重写', expand: '扩写', polish: '润色', save: '手动保存', restore: '恢复版本', reply: '回复', write_chapter: '写下一章', custom: '按要求修改' };
const CHAPTER_ACTION_LABEL = { generate: '生成本章', continue: '续写', rewrite: '重写', expand: '扩写', polish: '润色' };
const RIGHT_TABS = [['characters', '人物图鉴'], ['outline', '大纲'], ['bible', '故事圣经']];
// v0.5.0：右侧浮层抽屉（章节 / 人物 / 大纲 / 故事圣经 / 作品设置）；默认全部收起
const DRAWER_TABS = [['chapters', '章节', 'list'], ['characters', '人物', 'users'], ['outline', '大纲', 'list'], ['bible', '故事圣经', 'book-open'], ['settings', '作品设置', 'sliders']];
const DRAWER_TITLES = { chapters: '章节目录', characters: '人物图鉴', outline: '大纲', bible: '故事圣经', settings: '作品设置' };
const AUTO_N_KEY = 'deepfin.autowrite.customN';
function readAutoCustomN() { try { const n = Number(localStorage.getItem(AUTO_N_KEY)); return Number.isInteger(n) && n >= 1 ? n : 5; } catch { return 5; } }
function writeAutoCustomN(n) { try { localStorage.setItem(AUTO_N_KEY, String(n)); } catch { /* ignore */ } }
const THINK_LEVELS = ['auto', 'off', 'low', 'high', 'max'];
const THINK_LABELS = { auto: 'Auto', off: 'Off', low: 'Low', high: 'High', max: 'Max' };
const THINK_INDEX = { auto: 0, off: 1, low: 2, high: 3, max: 4 };

function asArray(v) { return Array.isArray(v) ? v : []; }
function clone(v) { return JSON.parse(JSON.stringify(v)); }
function charInitial(name) { return String(name || '人').trim().slice(0, 1) || '人'; }

export async function renderWork(container, ctx) {
  const pid = ctx.route.id;
  const base = `/projects/${encodeURIComponent(pid)}`;

  let st = {
    loading: true, loadError: '', fatal: false,
    project: null, stats: null, outline: null, chapters: [], messages: [], characters: [], bible: null, bibleDraft: null, images: [], autoWrite: null, autoTask: null,
    drawer: null, // 'chapters'|'characters'|'outline'|'bible'|'settings'|null（同时只开一个）
    selectedChapterId: null, chapterFilter: 'all',
    chapterView: null, // { chapter, mode, blocks, dirty, activeBlock, generating, checking, check, error, saving }
    chatDraft: '', chatBusy: false, chatError: '', lastFailedMessage: null, outlineInstr: '',
    modelSettings: null, chatOverride: { open: false, channelId: null, model: null, thinking: 'auto' }, chatQuickOpen: false,
    outlineBusy: null, outlineError: '', outlineInstrDraft: '',
    exportOpen: false,
    autoLimitMode: 'all', // all | current | custom
    autoCustomN: readAutoCustomN(), autoAfter: 'pause',
    autoBusy: false, autoPollTimer: null, charExtractBusy: false,
    consistencyQueue: { running: null, pending: [] }, consistencyPollTimer: null, bibleFull: null,
    bibleBusy: false, savingBible: false,
  };
  let dead = false;
  const unsubs = new Set();
  const isActive = () => !dead && ctx.isActive();

  // ------------------------------------------------------------------ 本次临时切换（模型 / 思考强度；仅本次调用，不落盘）
  function capModels(cap) {
    const out = [];
    for (const ch of asArray(st.modelSettings?.channels)) {
      for (const m of asArray(ch.models)) if (asArray(m.capabilities).includes(cap)) out.push({ channelId: ch.id, channelName: ch.name, model: m.id });
    }
    return out;
  }
  function parseModelVal(v) {
    if (!v) return { channelId: null, model: null };
    const i = String(v).indexOf('|');
    return i > 0 ? { channelId: v.slice(0, i), model: v.slice(i + 1) } : { channelId: null, model: null };
  }
  function chatOverridePayload() {
    const o = st.chatOverride;
    const p = {};
    if (o.channelId && o.model) { p.channelId = o.channelId; p.model = o.model; }
    if (o.thinking && o.thinking !== 'auto') p.thinking = o.thinking;
    return Object.keys(p).length ? p : null;
  }
  function resetChatOverrideState(keepOpen = false) {
    st.chatOverride = { open: keepOpen, channelId: null, model: null, thinking: 'auto' };
  }
  function quickMenuHtml(chips, hasOutline) {
    const disabled = st.chatBusy || !hasOutline;
    const open = Boolean(st.chatQuickOpen) && !disabled;
    return `<div class="chat-quick${open ? ' is-open' : ''}"><button type="button" class="btn ghost sm chat-quick-toggle" data-studio-action="toggle-quick-menu" aria-expanded="${open}" aria-haspopup="true" aria-controls="chatQuickMenu" ${disabled ? 'disabled' : ''}>${icon('zap')} 快捷指令 <span class="chat-quick-caret" aria-hidden="true">${open ? '▴' : '▾'}</span></button>${open ? `<div class="chat-quick-panel" id="chatQuickMenu" role="menu" aria-label="快捷指令">${chips.map((c) => `<button type="button" role="menuitem" class="chip-btn" data-studio-action="quick-chip" data-message="${esc(c.msg)}" title="点击直接发送">${esc(c.label)}</button>`).join('')}</div>` : ''}</div>`;
  }
  function chatOverrideHtml() {
    const o = st.chatOverride;
    const models = capModels('text');
    const selVal = o.channelId && o.model ? `${o.channelId}|${o.model}` : '';
    const selected = models.find((m) => `${m.channelId}|${m.model}` === selVal);
    const summary = selected ? `${selected.model}` : '默认';
    const thinkLbl = THINK_LABELS[o.thinking] || 'Auto';
    if (!o.open) {
      return `<div class="chat-override"><button type="button" class="btn ghost sm chat-override-toggle" data-studio-action="toggle-chat-override" aria-expanded="false" aria-controls="chatOverridePanel">${icon('sliders')} 本次模型：${esc(summary)} · 思考：${esc(thinkLbl)} <span class="tiny muted">仅本次有效</span></button></div>`;
    }
    return `<div class="chat-override is-open"><button type="button" class="btn ghost sm chat-override-toggle" data-studio-action="toggle-chat-override" aria-expanded="true" aria-controls="chatOverridePanel">${icon('sliders')} 本次模型：${esc(summary)} · 思考：${esc(thinkLbl)} <span class="tiny muted">收起</span></button>
      <div class="chat-override-panel" id="chatOverridePanel">
        <label class="co-field"><span class="tiny muted">本次模型（仅本条消息）</span><select id="chatOverrideModel" class="input sm"><option value="">默认（按任务分配）</option>${models.map((m) => `<option value="${esc(m.channelId + '|' + m.model)}" ${selVal === m.channelId + '|' + m.model ? 'selected' : ''}>${esc(m.model)} · ${esc(m.channelName)}</option>`).join('')}</select></label>
        <div class="think-ctl ${o.thinking === 'auto' ? 'is-auto' : ''}" data-chat-think-ctl title="本次消息的思考强度（仅本次有效）">
          <span class="think-cap">思考</span>
          <div class="think-track-wrap"><span class="think-ticks" aria-hidden="true"><i></i><i></i><i></i><i></i></span><input type="range" class="think-range" min="0" max="4" step="1" value="${THINK_INDEX[o.thinking] ?? 0}" id="chatOverrideThink" aria-label="本次思考强度" aria-valuetext="${thinkLbl}"></div>
          <output class="think-val" id="chatOverrideThinkVal">${thinkLbl}</output>
        </div>
        <button type="button" class="btn ghost sm" data-studio-action="reset-chat-override">${icon('refresh')} 默认</button>
        <span class="tiny muted">仅本次有效，不改默认设置；发送后自动恢复默认。</span>
      </div></div>`;
  }

  // ------------------------------------------------------------------ 小工具
  const chapterById = (id) => st.chapters.find((c) => c.id === id) || null;
  const outlineChapterById = (id) => {
    for (const v of asArray(st.outline?.volumes)) for (const c of asArray(v.chapters)) if (c.id === id) return { ...c, volumeTitle: v.title };
    return null;
  };
  const chapterTitleOf = (id, fallbackIndex = null) => {
    const c = chapterById(id) || outlineChapterById(id);
    if (c) return c.title || `第 ${(Number(c.index ?? fallbackIndex) || 0) + 1} 章`;
    return fallbackIndex !== null ? `第 ${fallbackIndex + 1} 章` : '章节';
  };
  const imageById = (id) => st.images.find((x) => x.id === id) || null;
  const projectImgUrl = (id) => { const img = imageById(id); return img ? api.mediaUrl(img.url) : ''; };
  const autoConfirmed = () => Boolean(st.outline?.confirmedAt);
  const pendingChapters = () => st.chapters.filter((c) => !(c.content && c.content.trim()) && !chapterHasTextOrImage(c.id));
  function chapterHasTextOrImage(id) { const c = chapterById(id); return Boolean(c && c.content && c.content.trim()); }
  const wordCountOf = (ch) => Number(ch?.wordCount) || 0;

  function progressHtml(selector, percent) { return `<div class="studio-progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(percent)}"><div class="studio-progress-fill" ${selector}></div></div>`; }
  function applyProgressBars() {
    if (st.outlineBusy) { const el = container.querySelector('[data-outline-fill]'); if (el) setProgressWidth(el, Number(st.outlineBusy.progress) || 0); }
    if (st.autoWrite?.active) { const el = container.querySelector('[data-auto-fill]'); if (el) setProgressWidth(el, Number(st.autoTask?.progress) || 0); }
  }

  // ------------------------------------------------------------------ 初次加载
  function loadingHtml() {
    return `<div class="page studio-page"><div class="loading-block"><span class="spinner"></span> 正在打开创作台…</div></div>`;
  }

  async function loadInitial() {
    st.loading = true; st.loadError = ''; container.innerHTML = loadingHtml();
    try {
      const detail = await api.get(base);
      if (!isActive()) return;
      st.project = detail.project; st.stats = detail.stats || null;
      const [chs, msgs, chars, bible, imgs, aw, outlineRes, settingsRes, cqRes] = await Promise.all([
        api.get(`${base}/chapters`).catch(() => null),
        api.get(`${base}/messages?limit=500&offset=0`).catch(() => null),
        api.get(`${base}/characters`).catch(() => null),
        api.get(`${base}/story-bible`).catch(() => null),
        api.get(`${base}/images`).catch(() => null),
        api.get(`${base}/auto-write`).catch(() => null),
        detail.outline?.exists ? api.get(`${base}/outline`).catch(() => null) : Promise.resolve(null),
        api.get('/settings').catch(() => null),
        api.get(`${base}/consistency-queue`).catch(() => null),
      ]);
      if (!isActive()) return;
      st.modelSettings = settingsRes?.settings || null;
      st.chapters = asArray(chs?.items);
      st.messages = asArray(msgs?.items);
      st.characters = asArray(chars?.characters);
      st.bible = bible?.storyBible || null; st.bibleDraft = st.bible ? clone(st.bible) : null;
      st.images = asArray(imgs?.items);
      st.autoWrite = aw ? { ...aw } : null; st.autoTask = aw?.task || null;
      st.outline = outlineRes?.outline || null;
      st.consistencyQueue = cqRes || { running: null, pending: [] };
      st.selectedChapterId = st.chapters[0]?.id || null;
      st.loading = false;
      paintShell();
      renderAll();
      if (st.autoWrite?.active) startAutoPolling();
      if (queueActive(st.consistencyQueue)) startConsistencyPolling();
    } catch (err) {
      if (!isActive()) return;
      st.loading = false; st.loadError = errorText(err);
      container.innerHTML = `<div class="page studio-page"><div class="card">${emptyState('info', '创作台加载失败', st.loadError, `<div class="row wrap justify-center"><button type="button" class="btn primary" data-studio-action="reload-page">${icon('refresh')} 重试</button><a class="btn ghost" href="#/works">返回作品列表</a></div>`)}</div></div>`;
    }
  }

  function paintShell() {
    container.innerHTML = `<div class="page studio-page" data-studio-root>
      <div id="studioTop"></div>
      <div class="studio-toolbar" id="studioDrawerBar" aria-label="创作台入口"></div>
      <div class="studio-workspace">
        <section class="studio-center card" id="studioCenter" aria-label="创作区"></section>
        <div id="studioDrawer"></div>
      </div>
    </div>`;
  }

  function renderAll() {
    if (!isActive() || !container.querySelector('#studioTop')) return;
    renderTop(); renderLeft(); renderCenter();
  }

  async function reloadChapters() {
    const chs = await api.get(`${base}/chapters`).catch(() => null);
    if (chs?.items) st.chapters = chs.items;
  }
  async function reloadMessages() {
    const msgs = await api.get(`${base}/messages?limit=500&offset=0`).catch(() => null);
    if (msgs?.items) st.messages = msgs.items;
  }
  async function reloadImages() {
    const imgs = await api.get(`${base}/images`).catch(() => null);
    if (imgs?.items) st.images = imgs.items;
  }
  async function reloadCharacters() {
    const chars = await api.get(`${base}/characters`).catch(() => null);
    if (chars?.characters) st.characters = chars.characters;
  }
  async function reloadOutlineBundle() {
    const [chs, ol, bible, chars] = await Promise.all([
      api.get(`${base}/chapters`).catch(() => null), api.get(`${base}/outline`).catch(() => null),
      api.get(`${base}/story-bible`).catch(() => null), api.get(`${base}/characters`).catch(() => null),
    ]);
    if (chs?.items) st.chapters = chs.items;
    if (ol?.outline) st.outline = ol.outline;
    if (bible?.storyBible) { st.bible = bible.storyBible; st.bibleDraft = clone(st.bible); }
    if (chars?.characters) st.characters = chars.characters;
  }

  // ------------------------------------------------------------------ 顶部
  function renderTop() {
    const el = container.querySelector('#studioTop'); if (!el || !st.project) return;
    const p = st.project;
    const exportItems = [['txt', '全书 TXT', '合并为一个 .txt（含书名、卷/章标题；插图用占位符）'], ['md', 'Markdown', '单个 .md（图片引用指向 images/ 目录）'], ['mdzip', 'Markdown + 图片 ZIP', '推荐：.md 与 images/ 一起打包，图片可直接显示'], ['epub', 'EPUB 3', '电子书文件（含目录、插图与图注），可用常见阅读器打开']];
    el.innerHTML = `<div class="studio-top">
      <div class="studio-title-row">
        <a class="btn ghost sm studio-back" href="#/works">${icon('arrow-left')} 作品列表</a>
        <div class="studio-title-wrap"><h1 class="studio-title">${esc(p.title)}</h1><span class="tag accent">${esc(MODE_LABEL[p.writingMode] || p.writingMode)}</span><span class="tag">${esc(PACING_LABEL[p.pacing] || p.pacing)}</span>${p.writingMode === 'fanfic' && p.fanficSourceBookId ? '<span class="tag">同人来源书已指定</span>' : ''}</div>
        <div class="studio-top-actions">
          <div class="export-wrap">
            <button type="button" class="btn secondary sm" data-studio-action="toggle-export" aria-expanded="${st.exportOpen}">${icon('download')} 导出 ▾</button>
            ${st.exportOpen ? `<div class="export-menu" role="menu" aria-label="导出作品"><div class="export-menu-title">导出全书（只含已写章节，不调用 AI）</div>${exportItems.map(([k, label, desc]) => `<button type="button" class="export-item" role="menuitem" data-export="${k}"><b>${label}</b><span>${desc}</span></button>`).join('')}</div>` : ''}
          </div>
          <button type="button" class="btn danger-outline sm" data-studio-action="delete-project">${icon('trash')} 删除作品</button>
        </div>
      </div>
    </div>`;
  }

  // ------------------------------------------------------------------ 左侧章节目录
  function chapterRowHtml(ch) {
    const full = chapterById(ch.id) || {};
    const status = full.status || ch.status || 'pending';
    const writing = Boolean(st.autoWrite?.active && st.autoWrite.currentChapterId === ch.id);
    const checking = isChapterChecking(ch.id);
    const active = st.chapterView?.chapterId === ch.id;
    const label = checking ? '检查中…' : writing ? '写作中' : (STATUS_LABEL[status] || status);
    const words = Number(full.wordCount) || 0;
    return `<button type="button" class="ch-row ${active ? 'active' : ''} ${writing || checking ? 'writing' : ''}" data-studio-action="open-chapter" data-id="${esc(ch.id)}" title="${esc(ch.title || '')}">
      <span class="ch-no">${String((Number(ch.index) || 0) + 1).padStart(2, '0')}</span>
      <span class="ch-name">${esc(ch.title || '未命名章节')}</span>
      <span class="ch-meta"><span class="ch-status st-${writing || checking ? 'writing' : status}">${label}</span><span class="ch-words">${words ? `${fmtNum(words)} 字` : ''}</span></span>
    </button>`;
  }

  function chaptersPanelHtml() {
    const volumes = asArray(st.outline?.volumes);
    const seen = new Set();
    const filter = st.chapterFilter || 'all';
    const statusOf = (id) => chapterById(id)?.status || 'pending';
    const matches = (id) => filter === 'all' || statusOf(id) === filter;
    const counts = { all: st.chapters.length, pending: 0, draft: 0, done: 0 };
    for (const c of st.chapters) { const s = c.status || 'pending'; if (counts[s] !== undefined) counts[s]++; }
    let body = '';
    if (volumes.length) {
      for (const vol of volumes) {
        const all = asArray(vol.chapters);
        all.forEach((ch) => seen.add(ch.id));
        const visible = all.filter((ch) => matches(ch.id));
        if (visible.length === 0) continue;
        body += `<div class="vol-block"><div class="vol-title">${esc(vol.title || '正文')}<span>${visible.length}${visible.length !== all.length ? `/${all.length}` : ''} 章</span></div>${visible.map(chapterRowHtml).join('')}</div>`;
      }
    }
    const rest = st.chapters.filter((c) => !seen.has(c.id) && matches(c.id));
    if (rest.length) body += `<div class="vol-block"><div class="vol-title">其它章节<span>${rest.length} 章</span></div>${rest.map(chapterRowHtml).join('')}</div>`;
    if (!st.chapters.length) body = `<div class="studio-side-empty">${icon('book-open')}<p>还没有章节。<br>先生成大纲，章节目录会出现在这里。</p></div>`;
    else if (!body) body = `<div class="studio-side-empty">${icon('list')}<p>没有符合筛选的章节。</p></div>`;
    const filters = [['all', '全部'], ['pending', '待写'], ['draft', '草稿'], ['done', '已写']];
    const cur = st.chapterView?.chapterId ? chapterById(st.chapterView.chapterId) : null;
    return `<div class="studio-panel-head"><h2 class="studio-panel-title">章节目录</h2><span class="tag">${st.chapters.length} 章</span></div>
      ${cur ? `<div class="studio-drawer-current">${icon('book-open')} 当前：第 ${(Number(cur.index) || 0) + 1} 章 ${esc(cur.title || '')}</div>` : ''}
      <div class="ch-filters" role="group" aria-label="章节状态筛选">${filters.map(([k, l]) => `<button type="button" class="ch-filter ${filter === k ? 'active' : ''}" data-chapter-filter="${k}" aria-pressed="${filter === k}">${l} <span>${counts[k] || 0}</span></button>`).join('')}</div>
      <div class="studio-chapters">${body}</div>`;
  }

  function settingsPanelHtml() {
    const p = st.project;
    if (!p) return '';
    return `<div class="studio-settings-panel">
      <div class="field"><div class="f-label">写作模式</div>
        <div class="seg" role="group" aria-label="写作模式"><button type="button" class="${p.writingMode === 'original' ? 'active' : ''}" aria-pressed="${p.writingMode === 'original'}" data-studio-action="set-mode" data-value="original">原创参照</button><button type="button" class="${p.writingMode === 'fanfic' ? 'active' : ''}" aria-pressed="${p.writingMode === 'fanfic'}" data-studio-action="set-mode" data-value="fanfic">同人续写·改写</button></div>
        <div class="field-note">${esc(WRITE_LABEL[p.writingMode] || '')}</div>
      </div>
      <div class="field"><div class="f-label">创作节奏</div>
        <div class="seg accent" role="group" aria-label="创作节奏"><button type="button" class="${p.pacing === 'collab' ? 'active' : ''}" aria-pressed="${p.pacing === 'collab'}" data-studio-action="set-pacing" data-value="collab">人机协作</button><button type="button" class="${p.pacing === 'auto' ? 'active' : ''}" aria-pressed="${p.pacing === 'auto'}" data-studio-action="set-pacing" data-value="auto">全自动连写</button></div>
        <div class="field-note">${esc(PACE_LABEL[p.pacing] || '')}</div>
      </div>
      <div class="studio-settings-meta">
        <div><span class="tiny muted">题材</span><b>${esc(p.genre || '—')}</b></div>
        <div><span class="tiny muted">每章字数</span><b>${fmtNum(p.chapterLength || 0)} 字</b></div>
        <div><span class="tiny muted">计划章数</span><b>${fmtNum(p.plannedChapters || 0)} 章</b></div>
        <div><span class="tiny muted">叙事视角</span><b>${esc(p.pov || p.perspective || '—')}</b></div>
      </div>
      <div class="field-note">切换写作模式或创作节奏后立即保存；全自动连写可在中间创作区开始，并选择本次连写章数与写完后动作。</div>
    </div>`;
  }

  function renderDrawerBar() {
    const el = container.querySelector('#studioDrawerBar'); if (!el) return;
    if (!st.project) { el.innerHTML = ''; return; }
    el.innerHTML = `<div class="studio-toolbar-hint"><span class="studio-toolbar-label">${icon('sliders')} 作品入口</span><span class="tiny muted">点一下展开右侧浮层；再点同一入口、点 ×、点遮罩或按 Esc 收起</span></div>
      <div class="studio-toolbar-btns" role="group" aria-label="创作台入口">${DRAWER_TABS.map(([k, label, ic]) => `<button type="button" class="studio-drawer-btn ${st.drawer === k ? 'active' : ''}" data-studio-action="drawer" data-drawer="${k}" aria-expanded="${st.drawer === k}" aria-controls="studioDrawerPanel">${icon(ic)} ${label}${k === 'chapters' ? `<span class="tab-count">${st.chapters.length}</span>` : ''}${k === 'characters' ? `<span class="tab-count">${st.characters.length}</span>` : ''}${k === 'outline' && st.outline && !autoConfirmed() ? '<span class="tab-dot" title="大纲待确认"></span>' : ''}</button>`).join('')}</div>`;
  }

  function renderDrawer() {
    const root = container.querySelector('#studioDrawer'); if (!root) return;
    if (!st.drawer) { root.innerHTML = ''; return; }
    const k = st.drawer;
    let body = '';
    if (k === 'chapters') body = chaptersPanelHtml();
    else if (k === 'characters') body = charactersPanelHtml();
    else if (k === 'outline') body = outlinePanelHtml();
    else if (k === 'bible') body = biblePanelHtml();
    else body = settingsPanelHtml();
    root.innerHTML = `<div class="studio-drawer-overlay" data-studio-action="drawer-close" aria-hidden="true"></div>
      <aside class="app-drawer studio-drawer" id="studioDrawerPanel" role="dialog" aria-modal="false" aria-label="${esc(DRAWER_TITLES[k] || '')}">
        <div class="app-drawer-head"><h2 class="app-drawer-title">${icon(DRAWER_TABS.find((t) => t[0] === k)?.[2] || 'list')} ${esc(DRAWER_TITLES[k] || '')}</h2><button type="button" class="icon-btn app-drawer-close" data-studio-action="drawer-close" aria-label="收起抽屉" title="收起">${icon('x')}</button></div>
        <div class="app-drawer-body">${body}</div>
      </aside>`;
  }

  function renderLeft() { renderDrawerBar(); renderDrawer(); }

  function setDrawer(k, { focus = true } = {}) {
    const prev = st.drawer;
    if (prev === k) k = null;
    st.drawer = k;
    renderDrawerBar(); renderDrawer();
    if (focus) setTimeout(() => {
      if (!isActive()) return;
      const target = k ? container.querySelector('#studioDrawerPanel .app-drawer-close') : (prev ? container.querySelector(`#studioDrawerBar [data-drawer="${prev}"]`) : null);
      try { target?.focus(); } catch { /* ignore */ }
    }, 0);
  }

  // ------------------------------------------------------------------ 中间：对话
  function quickChips() {
    const firstChar = st.characters[0]?.name || '主角';
    return [
      { label: '根据大纲写下一章', msg: '根据大纲写下一章' },
      { label: '续写一段', msg: '续写一段' },
      { label: `让${firstChar}更克制`, msg: `让${firstChar}更克制` },
      { label: '加一个雨夜反转', msg: '加一个雨夜反转' },
      { label: '扩写到 800 字', msg: '扩写到 800 字' },
      { label: '改成第一人称', msg: '改成第一人称' },
      { label: '润色这一章', msg: '润色这一章' },
    ];
  }

  function messagesHtml() {
    if (st.messages.length === 0) return `<div class="chat-welcome"><div class="empty-ic">${icon('sparkles')}</div><h3>${st.outline ? '开始对话式创作' : '先生成大纲，再开始写'}</h3><p>${st.outline ? '在下方输入你的要求，或点击快捷指令。你可以让它写下一章、续写、重写、扩写、润色，或者只和它讨论剧情。' : '还没有大纲。生成大纲后，章节目录与右侧故事圣经会自动初始化，然后就可以在对话里逐章创作。'}</p></div>`;
    return st.messages.map((m) => {
      const mine = m.role === 'user';
      if (mine) return `<div class="msg user"><div class="msg-bubble">${esc(m.content)}</div></div>`;
      const draft = m.hasDraft && m.chapterId;
      const c = chapterById(m.chapterId) || outlineChapterById(m.chapterId);
      const draftCard = draft ? `<button type="button" class="draft-card" data-studio-action="open-chapter" data-id="${esc(m.chapterId)}">
          <span class="draft-ic">${icon('file')}</span>
          <span class="draft-main"><b>${esc(c?.title || '章节草稿')}</b><span class="tiny muted">${ACTION_LABEL[m.action] || m.action || '草稿'} · ${fmtNum(c?.wordCount || 0)} 字${m.versionId ? ` · 版本 ${esc(String(m.versionId).slice(0, 10))}…` : ''}</span></span>
          <span class="draft-open">查看草稿 ${icon('arrow-right')}</span>
        </button>` : '';
      const toolMeta = m.meta && Array.isArray(m.meta.changes) && m.meta.changes.length
        ? '<div class="msg-tool-meta" aria-label="已执行的作品修改">' + m.meta.changes.slice(0, 8).map((c) => '<span class="msg-tool-chip">' + icon('check') + ' ' + esc(c) + '</span>').join('') + (m.meta.changes.length > 8 ? '<span class="msg-tool-chip">+' + (m.meta.changes.length - 8) + '</span>' : '') + '</div>'
        : '';
      return '<div class="msg assistant"><span class="msg-av">' + icon('fish') + '</span><div class="msg-col"><div class="msg-bubble">' + esc(m.content) + '</div>' + toolMeta + draftCard + '</div></div>';
    }).join('');
  }

  function autoPendingCount() {
    // 章节列表接口只返回摘要（hasContent 布尔，不含正文）——判断待写章节必须用 hasContent
    return st.chapters.filter((c) => (typeof c.hasContent === 'boolean' ? !c.hasContent : !(c.content && c.content.trim()))).length;
  }
  function autoLimitValue() {
    const pending = autoPendingCount();
    if (st.autoLimitMode === 'current') return 1;
    if (st.autoLimitMode === 'custom') {
      const n = Number.parseInt(String(st.autoCustomN), 10);
      const fallback = Math.min(5, Math.max(1, pending));
      // 文案/次数框保留用户填写的 N（默认 5）；实际写入时超过剩余按剩余算（后端与 startAutoWrite 都会夹取）
      return Number.isInteger(n) && n >= 1 ? n : fallback;
    }
    return 'all';
  }
  function autoLimitLabel(limit) { return limit === 'all' ? '全部剩余' : `${limit} 章`; }
  function autoStartLabel() {
    const what = st.autoLimitMode === 'current' ? '写完本章' : (st.autoLimitMode === 'custom' ? `自定义 ${autoLimitValue()} 章` : '全部剩余');
    return `开始全自动连写（${what}）`;
  }

  function autoBannerHtml() {
    if (!st.outline) return '';
    const aw = st.autoWrite || {};
    const active = Boolean(aw.active);
    if (st.project.pacing !== 'auto' && !active) return '';
    const pendingCount = autoPendingCount();
    const cur = chapterById(aw.currentChapterId) || outlineChapterById(aw.currentChapterId);
    const task = st.autoTask || aw.task || null;
    const pct = active ? Math.max(0, Math.min(100, Number(task?.progress) || 0)) : 0;
    const reason = aw.stopReason || aw.result?.stopReason || '';
    const activeLimit = aw.limit === undefined ? 'all' : aw.limit;
    const activeAfter = aw.after === 'cancel' ? 'cancel' : 'pause';
    const pendingAfter = aw.afterChapterAction === 'pause' || aw.afterChapterAction === 'cancel' ? aw.afterChapterAction : null;
    const remaining = aw.pendingChapterIds?.length ?? pendingCount;
    let stateText;
    if (active) {
      if (aw.cancelling) stateText = '正在立即取消（中断当前生成）…';
      else if (aw.paused) {
        if (reason === 'limit-pause') stateText = `已达到本批 ${autoLimitLabel(activeLimit)}，已暂停（可点「继续」开始新一批）`;
        else if (reason === 'after-chapter-pause') stateText = '本章已写完并暂停（可点「继续」）';
        else stateText = `已暂停${cur ? `（当前章：${cur.title}）` : '（当前章完成后生效）'}`;
      } else stateText = `正在写作${cur ? `：第 ${(Number(cur.index) || 0) + 1} 章 ${cur.title}` : '…'}`;
    } else if (pendingCount === 0 && st.chapters.length > 0) {
      stateText = (reason === 'limit-cancel' || reason === 'after-chapter-cancel') ? '达到本次连写上限已停止 · 全部章节已写完' : '全部章节已写完';
    } else if (reason === 'limit-cancel') stateText = `达到本次连写 ${autoLimitLabel(aw.result?.limit ?? aw.limit ?? 'all')} 已停止（已写章节保留，可再次开始）`;
    else if (reason === 'after-chapter-cancel') stateText = '本章写完后已停止（已写章节保留，可再次开始）';
    else if (reason === 'user-cancel') stateText = '已取消连写（已写章节保留，可再次开始）';
    else if (reason === 'interrupted') stateText = '上次连写被中断（已写章节保留，可再次开始）';
    else stateText = `还有 ${pendingCount} 章未写`;
    const activeButtons = `<button type="button" class="btn secondary sm" data-studio-action="${aw.paused ? 'auto-resume' : 'auto-pause'}" ${st.autoBusy || aw.cancelling ? 'disabled' : ''}>${aw.paused ? `${icon('arrow-right')} 继续` : `${icon('pause')} 暂停`}</button><button type="button" class="btn danger-outline sm" data-studio-action="auto-cancel" title="立即中断当前正在生成的章节请求" ${st.autoBusy || aw.cancelling ? 'disabled' : ''}>${icon('x')} 立即取消连写（中断当前生成）</button>`;
    const startButton = (pendingCount > 0 && autoConfirmed() && !active)
      ? `<button type="button" class="btn primary" data-studio-action="auto-start" ${st.autoBusy ? 'disabled' : ''}>${icon('zap')} <span data-auto-start-label>${esc(autoStartLabel())}</span></button>`
      : (pendingCount > 0 && !autoConfirmed() && !active ? `<button type="button" class="btn primary" data-studio-action="auto-start" disabled title="请先确认大纲">${icon('zap')} <span data-auto-start-label>${esc(autoStartLabel())}</span></button><span class="tiny muted">确认大纲后才能开始连写</span>` : '');
    const options = !active ? `<div class="auto-options">
        <div class="auto-opt-row"><span class="auto-opt-label">本次连写</span>
          <div class="seg" role="group" aria-label="本次连写章数"><button type="button" class="${st.autoLimitMode === 'all' ? 'active' : ''}" aria-pressed="${st.autoLimitMode === 'all'}" data-studio-action="auto-limit" data-value="all">全部剩余</button><button type="button" class="${st.autoLimitMode === 'current' ? 'active' : ''}" aria-pressed="${st.autoLimitMode === 'current'}" data-studio-action="auto-limit" data-value="current">写完本章</button><button type="button" class="${st.autoLimitMode === 'custom' ? 'active' : ''}" aria-pressed="${st.autoLimitMode === 'custom'}" data-studio-action="auto-limit" data-value="custom">自定义 N 章</button></div>
          ${st.autoLimitMode === 'custom' ? `<label class="auto-n-wrap" for="autoCustomN"><span class="tiny muted">N</span><input id="autoCustomN" class="input auto-n-input" type="number" min="1" max="${Math.max(1, pendingCount)}" step="1" inputmode="numeric" value="${esc(String(st.autoCustomN))}" aria-label="自定义本次连写章数"><span class="tiny muted">章（1–${Math.max(1, pendingCount)}，默认 5，超过剩余按剩余算）</span></label>` : ''}
        </div>
        <div class="auto-opt-row"><span class="auto-opt-label">写完后</span>
          <div class="seg" role="group" aria-label="达到本次连写章数后"><button type="button" class="${st.autoAfter === 'pause' ? 'active' : ''}" aria-pressed="${st.autoAfter === 'pause'}" data-studio-action="auto-after" data-value="pause">暂停（可继续）</button><button type="button" class="${st.autoAfter === 'cancel' ? 'active' : ''}" aria-pressed="${st.autoAfter === 'cancel'}" data-studio-action="auto-after" data-value="cancel">取消</button></div>
          <span class="tiny muted">暂停：继续时开启新一批（计数清零，额度仍是同一 limit）；取消：优雅结束，已写章节保留</span>
        </div>
        ${pendingCount > 0 ? `<div class="auto-start-row">${startButton}</div>` : ''}
      </div>` : '';
    const activeExtra = active ? `${progressHtml('data-auto-fill', pct)}<div class="tiny muted auto-sub">${Math.round(pct)}%${task?.stage ? ` · ${esc(stageLabel(task.stage))}` : ''} · ${activeLimit === 'all' ? `本次已写 ${Number(aw.batchWritten) || 0} 章` : `本批 ${Number(aw.batchWritten) || 0} / ${activeLimit} 章`} · 剩余 ${remaining} 章 · 写完后${activeAfter === 'cancel' ? '取消' : '暂停'}</div>
      <div class="auto-queue-row">
        <span class="auto-opt-label">本章写完后</span>
        <div class="seg sm" role="group" aria-label="本章写完后一次性指令"><button type="button" class="${pendingAfter === 'pause' ? 'active' : ''}" aria-pressed="${pendingAfter === 'pause'}" data-studio-action="auto-stop-after" data-action="pause" ${st.autoBusy || aw.cancelling ? 'disabled' : ''}>暂停</button><button type="button" class="${pendingAfter === 'cancel' ? 'active' : ''}" aria-pressed="${pendingAfter === 'cancel'}" data-studio-action="auto-stop-after" data-action="cancel" ${st.autoBusy || aw.cancelling ? 'disabled' : ''}>取消</button></div>
        ${pendingAfter ? `<span class="tag warn">待生效：本章写完后${pendingAfter === 'pause' ? '暂停' : '取消'}</span><button type="button" class="link-btn tiny" data-studio-action="auto-stop-after" data-action="" ${st.autoBusy ? 'disabled' : ''}>撤销</button>` : '<span class="tiny muted">一次性指令，不打断当前生成；完成后可撤销设置</span>'}
      </div>` : '';
    return `<div class="auto-banner ${active ? 'is-active' : ''}">
      <div class="auto-head"><div class="auto-title">${icon('zap')} 全自动连写 <span class="tiny muted">${esc(stateText)}</span></div><div class="row gap-8 wrap">${active ? activeButtons : ''}</div></div>
      ${activeExtra}
      ${options}
    </div>`;
  }

  function outlineBusyHtml() {
    if (!st.outlineBusy) return '';
    const pct = Math.max(0, Math.min(100, Number(st.outlineBusy.progress) || 0));
    return `<div class="studio-task-card" role="status"><div class="row between gap-8"><b><span class="spinner sm"></span> 正在生成大纲…</b><span class="tiny muted">${esc(stageLabel(st.outlineBusy.stage) || '准备中')}</span></div>${progressHtml('data-outline-fill', pct)}<div class="tiny muted">${Math.round(pct)}%${st.outlineBusy.message ? ` · ${esc(st.outlineBusy.message)}` : ''}</div></div>`;
  }

  function renderChat() {
    const hasOutline = Boolean(st.outline);
    const confirmed = autoConfirmed();
    const chips = quickChips();
    const needConfirm = hasOutline && !confirmed && st.project.pacing === 'collab';
    const top = `<div class="studio-center-head"><div><b class="studio-center-title">对话式创作</b><span class="tiny muted">把要求告诉知鱼：写下一章、续写、重写、扩写、润色，或只是聊聊想法。</span></div><div class="studio-head-tags">${hasOutline ? `<span class="tag ${confirmed ? 'ok' : 'warn'}">${confirmed ? `${icon('check')} 大纲已确认` : '大纲待确认'}</span><span class="tag">${fmtNum(st.chapters.length)} 章</span>` : '<span class="tag warn">尚未生成大纲</span>'}</div></div>`;
    const emptyBlock = !hasOutline ? `<div class="chat-empty card"><div class="empty-ic">${icon('sparkles')}</div><h3>先为这部作品生成大纲</h3><p>知鱼会结合你选的口味档案、作品灵感与${st.project.writingMode === 'fanfic' ? '来源原书' : '写作偏好'}，生成故事设定（核心卖点、人物卡、世界观、主线节拍、伏笔）与分卷分章大纲。生成后可以在右侧查看、编辑并确认，再开始逐章写作。</p>
        ${st.outlineError ? `<div class="import-error" role="alert">${icon('info')}<div><b>大纲生成失败</b><div>${esc(st.outlineError)}</div></div></div>` : ''}
        <div class="field"><label class="f-label" for="outlineInstructions">给大纲的额外要求 <span class="opt">可选 · 最多 2000 字</span></label><textarea id="outlineInstructions" class="input" rows="2" maxlength="2000" placeholder="例如：节奏更慢一些，加强悬疑线；主角的动机更克制。" ${st.outlineBusy ? 'disabled' : ''}>${esc(st.outlineInstrDraft || '')}</textarea></div>
        <button type="button" class="btn primary lg" data-studio-action="generate-outline" ${st.outlineBusy ? 'disabled' : ''}>${st.outlineBusy ? '<span class="spinner sm"></span> 正在生成大纲…' : `${icon('sparkles')} 生成大纲`}</button>
        <div class="tiny muted u-mt8">由文字模型完成（不画图），耗时约 30–90 秒；${st.project.pacing === 'auto' ? '全自动连写模式下生成后会自动确认大纲，随后可点击「开始全自动连写」。' : '人机协作模式下生成后需要你确认大纲才能逐章写作。'}</div>
      </div>` : '';
    const chatBody = `<div class="chat-messages" id="chatMessages" tabindex="0" aria-label="创作对话">
        ${st.messages.length === 0 && hasOutline ? messagesHtml() : ''}
        ${messagesHtml()}
        ${st.chatBusy ? `<div class="msg assistant typing"><span class="msg-av">${icon('fish')}</span><div class="msg-col"><div class="msg-bubble typing-bubble"><span class="spinner sm"></span> 书写中…</div></div></div>` : ''}
      </div>
      ${st.chatError ? `<div class="chat-error" role="alert">${icon('info')}<span class="grow">${esc(st.chatError)}</span>${st.lastFailedMessage ? `<button type="button" class="btn secondary sm" data-studio-action="retry-chat">${icon('refresh')} 重试</button>` : ''}</div>` : ''}
      <div class="chat-composer">
        <div class="chat-tools-row">
          ${quickMenuHtml(chips, hasOutline)}
          ${chatOverrideHtml()}
        </div>
        <div class="chat-input-row">
          <textarea id="chatInput" class="input chat-input" rows="2" maxlength="2000" placeholder="${hasOutline ? '告诉知鱼你想怎么写…（Enter 发送，Shift+Enter 换行）' : '先生成大纲后再开始对话'}" ${st.chatBusy || !hasOutline ? 'disabled' : ''} aria-label="创作要求">${esc(st.chatDraft)}</textarea>
          <button type="button" class="btn primary chat-send" data-studio-action="send-chat" ${st.chatBusy || !hasOutline ? 'disabled' : ''}>${st.chatBusy ? '<span class="spinner sm"></span>' : icon('arrow-right')} 发送</button>
        </div>
        <div class="tiny muted chat-tip">Enter 发送 / Shift+Enter 换行；对话里的写改操作会保存为新版本；草稿卡可点开查看或编辑。</div>
      </div>`;
    return `${top}${autoBannerHtml()}${outlineBusyHtml()}${needConfirm ? `<div class="studio-notice warn">${icon('info')}<span class="grow">人机协作模式下需要先确认大纲，才能逐章写作。你可以在右侧「大纲」查看与编辑后确认。</span><button type="button" class="btn primary sm" data-studio-action="confirm-outline">${icon('check')} 确认大纲</button></div>` : ''}${hasOutline && st.project.pacing === 'auto' && !confirmed ? `<div class="studio-notice">${icon('info')}<span class="grow">全自动连写模式下大纲尚未确认。</span><button type="button" class="btn primary sm" data-studio-action="confirm-outline">${icon('check')} 确认大纲并开始连写</button></div>` : ''}${emptyBlock}${hasOutline ? chatBody : ''}`;
  }

  function renderCenter(opts = {}) {
    const el = container.querySelector('#studioCenter'); if (!el) return;
    if (st.chapterView) { renderChapterInto(el); return; }
    el.innerHTML = `<div class="studio-center-inner chat-view">${renderChat()}</div>`;
    applyProgressBars();
    if (opts.scrollTop) el.scrollTop = 0;
    if (!st.chapterView && st.outline) {
      const msgs = el.querySelector('#chatMessages'); if (msgs) msgs.scrollTop = msgs.scrollHeight;
      if (opts.focusInput) { const inp = el.querySelector('#chatInput'); if (inp) inp.focus(); }
    }
  }

  // ------------------------------------------------------------------ 中间：章节阅读 / 编辑
  function emptyChapterHint() {
    return `<div class="chat-welcome"><div class="empty-ic">${icon('file')}</div><h3>这一章还没有正文</h3><p>点击上方「生成本章」让 AI 按大纲写这一章；也可以点「编辑」自己写，或回到对话里让知鱼根据你的要求写。</p></div>`;
  }

  // ------------------------------------------------------------------ S4 套路词 / S5 文风贴合度（v0.2.0 阶段 2）
  const fitEnabled = () => Boolean(st.modelSettings?.analysis?.styleFit);
  async function refreshChapterCliches(chapterId, { render = true } = {}) {
    if (!chapterId) return;
    try {
      const cl = await api.get(`${base}/chapters/${encodeURIComponent(chapterId)}/cliches`);
      if (!isActive() || st.chapterView?.chapterId !== chapterId) return;
      st.chapterView = { ...st.chapterView, cliches: cl };
      if (render) renderCenter();
    } catch { /* 扫描失败不影响阅读 */ }
  }
  function applyFitBars() {
    for (const el of container.querySelectorAll('[data-fit-bar]')) el.style.width = `${Math.max(0, Math.min(100, Number(el.dataset.fitBar) || 0))}%`;
  }
  async function runStyleFit() {
    const cv = st.chapterView; if (!cv || cv.fitBusy) return;
    cv.fitBusy = true; cv.error = ''; renderCenter();
    try {
      const data = await api.post(`${base}/chapters/${encodeURIComponent(cv.chapterId)}/style-fit`, {});
      if (!isActive()) return;
      const fit = data.styleFit;
      if (st.chapterView?.chapterId === cv.chapterId) st.chapterView = { ...st.chapterView, chapter: { ...st.chapterView.chapter, styleFit: fit }, fitBusy: false };
      const idx = st.chapters.findIndex((c) => c.id === cv.chapterId);
      if (idx >= 0) st.chapters[idx] = { ...st.chapters[idx], styleFit: fit };
      renderCenter();
      toast(`文风贴合度评估完成：${fit.score} 分${fit.llmError ? '（本地指标；LLM 评审不可用）' : ''}`, 'success');
    } catch (e) {
      if (!isActive()) return;
      cv.fitBusy = false; cv.error = errorText(e); renderCenter(); toast(cv.error, 'error');
    }
  }
  function chapterInsightsHtml(cv) {
    const cl = cv.cliches;
    const clichePart = cl && !cv.generating ? `<details class="cliche-box" ${cl.total > 0 ? 'open' : ''}>
        <summary>${icon('info')} 套路词检测：<b>${Number(cl.total) || 0}</b> 处${cl.distinct ? `（${cl.distinct} 个词）` : ''}<span class="tiny muted"> · 按设置里的 AI 腔词表（${cl.wordCount ?? 0} 个词）确定性扫描</span></summary>
        ${cl.total > 0 ? `<ul class="cliche-list">${(cl.hits || []).map((h) => `<li><span class="tag warn">${esc(h.word)} ×${h.count}</span>${(h.contexts || []).map((x) => `<div class="cliche-ctx tiny muted">…${esc(x.before)}<mark>${esc(x.text)}</mark>${esc(x.after)}…</div>`).join('')}</li>`).join('')}</ul>` : '<div class="tiny muted">未发现套路词。润色/重写时仍会自动附带「避免使用这些套路词」的约束。</div>'}
        <div class="tiny muted">可在 设置 → 分析与文笔 修改词表；润色/重写/生成提示词自动附带「避免套路词」约束。</div>
      </details>` : '';
    const showFit = fitEnabled() || cv.chapter?.styleFit;
    const fit = cv.chapter?.styleFit;
    const fitPart = !showFit || cv.generating ? '' : `<section class="stylefit-panel" aria-label="文风贴合度">
        <div class="row between wrap gap-8">
          <div class="row gap-8 wrap"><b>${icon('sliders')} 文风贴合度</b>${fit ? `<span class="tag ${fit.score >= 75 ? 'ok' : fit.score >= 50 ? 'warn' : 'danger'}">${fit.score} 分</span><span class="tiny muted">本地 ${fit.localScore}${fit.llmScore !== null && fit.llmScore !== undefined ? ` · LLM ${fit.llmScore}` : ''} · ${{ book: '对比本书文风目标', chapters: '对比本作品其他章节', default: '对比通用目标' }[fit.baseline] || fit.baseline || ''}${fit.at ? ` · ${esc(timeAgo(fit.at))}` : ''}${fit.model ? ` · ${esc(fit.model)}` : ''}</span>` : '<span class="tag">尚未评估</span><span class="tiny muted">开启 S5 后每次生成/改写会自动评估，也可手动评估</span>'}</div>
          <button type="button" class="btn secondary sm" data-studio-action="chapter-style-fit" ${cv.fitBusy || cv.checking || !String(cv.chapter?.content || '').trim() ? 'disabled' : ''}>${cv.fitBusy ? '<span class="spinner sm"></span> 评估中…' : `${icon('refresh')} ${fit ? '重评文风贴合度' : '评估文风贴合度'}`}</button>
        </div>
        ${fit ? `<div class="stylefit-body">
          ${(fit.reasons || []).length ? `<ul class="stylefit-reasons">${fit.reasons.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>` : ''}
          ${fit.subScores ? `<div class="stylefit-subs">${Object.entries(fit.subScores).map(([k, v]) => `<div class="stylefit-sub"><span class="fp-label">${esc(v.label || k)}</span><span class="fp-track"><i data-fit-bar="${Math.max(0, Math.min(100, Number(v.score) || 0))}"></i></span><span class="fp-val">${Number(v.score) || 0}</span></div>`).join('')}</div>` : ''}
          ${fit.llmError ? `<div class="tiny muted">LLM 评审不可用（${esc(fit.llmError.code || '')}），当前仅本地指标评分。</div>` : ''}
        </div>` : ''}
      </section>`;
    if (!clichePart && !fitPart) return '';
    return `<div class="chapter-insights" aria-label="文笔与套路词">${clichePart}${fitPart}</div>`;
  }

  function consistencyHtml() {
    const cv = st.chapterView; const c = cv?.check;
    if (cv && isChapterChecking(cv.chapterId) && !c) return '<section class="consistency-panel ok" aria-label="一致性自检进行中"><div class="consistency-head"><div><b>' + icon('shield') + ' 一致性自检进行中…</b><span class="tag">检查中…</span></div></div><p class="consistency-summary">后台自检完成后会自动刷新结果，不打断下一章写作。</p></section>';
    if (!c) return '';
    const issues = asArray(c.issues);
    const counts = c.counts || {};
    const sevClass = (s) => (s === '阻断' ? 'block' : s === '需改' ? 'need' : 'suggest');
    return `<section class="consistency-panel ${c.ok ? 'ok' : 'needs'}" aria-label="一致性自检结果">
      <div class="consistency-head"><div><b>${icon('shield')} 一致性自检结果</b><span class="tag ${c.ok ? 'ok' : 'warn'}">${c.ok ? '通过' : `需处理 ${Number(counts.blocking || 0) + Number(counts.needsFix || 0)} 项`}</span><span class="tiny muted">${esc(timeAgo(c.checkedAt))} · ${esc(c.model || '')}</span></div>
        ${issues.some((x) => x.severity !== '建议') ? `<button type="button" class="btn secondary sm" data-studio-action="consistency-fix" ${cv.generating ? 'disabled' : ''}>${icon('sparkles')} 让 AI 按建议修</button>` : ''}</div>
      <p class="consistency-summary">${esc(c.summary || '')}</p>
      ${issues.length ? `<div class="issue-list">${issues.map((it) => `<div class="issue-card sev-${sevClass(it.severity)}"><div class="issue-top"><span class="tag">${esc(it.severity || '建议')}</span><span class="tag">${esc(it.typeLabel || it.category || '')}</span><span class="tiny muted">${esc(it.location || '')}</span></div><div class="issue-desc">${esc(it.description || it.conflict || '')}</div>${it.evidence || it.quote ? `<blockquote class="issue-quote">${esc(it.evidence || it.quote)}</blockquote>` : ''}${it.suggestion ? `<div class="issue-sug"><b>建议：</b>${esc(it.suggestion)}</div>` : ''}</div>`).join('')}</div>` : '<div class="tiny muted">未发现问题，可以继续写作或保存为完成。</div>'}
    </section>`;
  }

  function editorBlocksHtml() {
    const cv = st.chapterView;
    const blocks = cv.blocks || [];
    const list = blocks.length ? blocks : [{ type: 'text', text: '' }];
    return list.map((b, i) => {
      if (b.type === 'image') {
        const url = projectImgUrl(b.id);
        return `<div class="ce-image-block width-${b.width || 'medium'}" data-ce-image="${i}">
          ${url ? `<img src="${esc(url)}" alt="${esc(b.caption || '插图')}" loading="lazy">` : `<div class="ce-missing">图片已不在项目图片库中（保存时会自动移除该标记）：${esc(b.caption || '')}</div>`}
          <div class="ce-img-controls">
            <input class="input" data-ce-caption="${i}" value="${esc(b.caption || '')}" placeholder="图注 / 情节描述（默认作为图片说明）" maxlength="120" aria-label="图注">
            <select class="input ce-width-select" data-ce-width="${i}" aria-label="图片宽度"><option value="small" ${b.width === 'small' ? 'selected' : ''}>小（40%）</option><option value="medium" ${b.width === 'medium' || !b.width ? 'selected' : ''}>中（70%）</option><option value="large" ${b.width === 'large' ? 'selected' : ''}>大（100%）</option></select>
            <button type="button" class="icon-btn sm" data-studio-action="ce-move-image" data-index="${i}" data-dir="-1" title="上移图片" aria-label="上移图片" ${i === 0 ? 'disabled' : ''}>↑</button>
            <button type="button" class="icon-btn sm" data-studio-action="ce-move-image" data-index="${i}" data-dir="1" title="下移图片" aria-label="下移图片" ${i === blocks.length - 1 ? 'disabled' : ''}>↓</button>
            <button type="button" class="icon-btn sm ce-del" data-studio-action="ce-delete-image" data-index="${i}" title="删除图片（只从本章移除，不删除图片库）" aria-label="删除图片">${icon('trash')}</button>
          </div>
        </div>`;
      }
      return `<div class="ce-text-wrap" data-ce-wrap="${i}"><textarea class="ce-text" data-ce-block="${i}" rows="3" placeholder="在这里写正文…（空行分段；选中或点击段落后再点「插入图片」，图片会插在该段之后）" aria-label="正文第 ${i + 1} 块">${esc(b.text || '')}</textarea></div>`;
    }).join('');
  }

  function resizeEditors() {
    for (const ta of $$('.ce-text', container)) {
      ta.style.height = 'auto';
      ta.style.height = `${Math.max(64, ta.scrollHeight + 2)}px`;
    }
  }

  function renderChapterInto(el) {
    const cv = st.chapterView; const chapter = cv.chapter;
    if (!chapter) { el.innerHTML = `<div class="studio-center-inner"><div class="loading-block"><span class="spinner"></span> 正在读取章节…</div></div>`; return; }
    const editing = cv.mode === 'edit';
    const status = chapter.status || 'pending';
    const content = chapter.content || '';
    const hasContent = Boolean(content.trim());
    const imagesById = new Map(st.images.map((im) => [im.id, im]));
    const readHtml = content.trim() ? `<article class="chapter-read">${renderProjectContentHtml(content, { esc, imgUrl: (scheme, id) => (scheme === 'img' && imagesById.get(id) ? api.mediaUrl(imagesById.get(id).url) : '') })}</article>` : emptyChapterHint();
    const aiButtons = editing ? '' : `<div class="chapter-ai-row">
        ${['generate', 'continue', 'rewrite', 'expand', 'polish'].map((a) => `<button type="button" class="btn ${a === 'generate' ? 'primary' : 'secondary'} sm" data-studio-action="chapter-generate" data-value="${a}" ${cv.generating || cv.checking ? 'disabled' : ''}>${a === 'generate' ? `${icon('pen')} ` : a === 'rewrite' ? `${icon('refresh')} ` : ''}${CHAPTER_ACTION_LABEL[a]}</button>`).join('')}
        <span class="tiny muted self-center">${hasContent ? '续写/重写/扩写/润色会保存为新版本；原插图标记会保留到结果末尾' : '本章还没有正文：可先生成，或点「编辑」自己写'}</span>
      </div>`;
    el.innerHTML = `<div class="studio-center-inner chapter-view">
      <div class="studio-center-head chapter-head">
        <div class="row gap-6 wrap"><button type="button" class="btn ghost sm" data-studio-action="back-to-chat">${icon('arrow-left')} 返回对话</button><span class="tag ${status === 'done' ? 'ok' : status === 'draft' ? 'accent' : ''}">${STATUS_LABEL[status] || status}</span><span class="tiny muted">${fmtNum(Number(chapter.wordCount) || 0)} 字</span>${cv.dirty ? '<span class="tag warn ce-dirty">未保存</span>' : ''}</div>
        <div class="row gap-6 wrap chapter-tools">
          ${editing
      ? `<button type="button" class="btn secondary sm" data-studio-action="chapter-insert-image">${icon('image')} 插入图片</button><button type="button" class="btn primary sm" data-studio-action="save-chapter" ${cv.saving ? 'disabled' : ''}>${cv.saving ? '<span class="spinner sm"></span>' : icon('check')} 保存</button><button type="button" class="btn ghost sm" data-studio-action="cancel-edit" ${cv.saving ? 'disabled' : ''}>取消</button>`
      : `<button type="button" class="btn secondary sm" data-studio-action="chapter-edit" ${cv.generating || cv.checking ? 'disabled' : ''}>${icon('edit')} 编辑</button><button type="button" class="btn secondary sm" data-studio-action="chapter-versions">${icon('clock')} 版本</button><button type="button" class="btn secondary sm" data-studio-action="chapter-check" ${cv.checking || cv.generating || !hasContent ? 'disabled' : ''}>${cv.checking ? '<span class="spinner sm"></span> 自检中…' : `${icon('shield')} 一致性自检`}</button><button type="button" class="btn ghost sm" data-studio-action="export-chapter">${icon('download')} 导出本章 TXT</button>`}
        </div>
      </div>
      ${!editing ? aiButtons : `<div class="editor-toolbar"><span class="editor-hint">${icon('image')} 点击或选中要插入图片的段落，再点「插入图片」——图片会插在该段之后。保存后生成新版本。</span>${cv.error ? `<span class="tag warn">${esc(cv.error)}</span>` : ''}</div>`}
      ${cv.error && !editing ? `<div class="import-error" role="alert">${icon('info')}<div><b>操作失败</b><div>${esc(cv.error)}</div></div></div>` : ''}
      ${cv.generating ? `<div class="ce-busy"><span class="spinner"></span> AI 正在${esc(CHAPTER_ACTION_LABEL[cv.generating] || '处理')}…（可能需要数十秒，请稍候）</div>` : ''}
      ${editing
      ? `<div class="chapter-editor" id="chapterEditor"><h2 class="chapter-read-title">第 ${(Number(chapter.index) || 0) + 1} 章 ${esc(chapter.title || '')}</h2><div class="ce-blocks">${editorBlocksHtml()}</div></div>`
      : `${consistencyHtml()}${chapterInsightsHtml(cv)}${readHtml}`}
    </div>`;
    if (editing) { resizeEditors(); const list = cv.blocks && cv.blocks.length ? cv.blocks : [{ type: 'text', text: '' }]; if (!cv.blocks || cv.blocks.length === 0) cv.blocks = list; }
    applyProgressBars();
    applyFitBars();
  }

  // ------------------------------------------------------------------ 右侧浮层抽屉（原右栏 tabs 的入口化）
  function renderRight() { renderDrawerBar(); renderDrawer(); }

  function renderRightBody() {
    if (st.drawer === 'chapters') return chaptersPanelHtml();
    if (st.drawer === 'characters') return charactersPanelHtml();
    if (st.drawer === 'outline') return outlinePanelHtml();
    if (st.drawer === 'bible') return biblePanelHtml();
    return settingsPanelHtml();
  }

  function charactersPanelHtml() {
    const cards = st.characters;
    return `<div class="right-tools"><span class="tiny muted">主要人物来自大纲与故事圣经；生成/上传的形象图会进入项目图片库。</span><button type="button" class="btn ghost sm" data-studio-action="extract-characters" ${st.charExtractBusy || st.autoWrite?.active ? 'disabled' : ''}>${st.charExtractBusy ? '<span class="spinner sm"></span>' : icon('sparkles')} 从正文提取</button></div>
      ${cards.length === 0 ? `<div class="studio-side-empty">${icon('users')}<p>还没有人物卡。<br>生成大纲后会自动初始化；也可以写几章后点「从正文提取」。</p></div>` : `<div class="char-grid">${cards.map((c) => `<button type="button" class="char-card" data-studio-action="open-character" data-id="${esc(c.id)}">
          ${c.hasImage && c.imageUrl ? `<img class="char-avatar" src="${esc(api.mediaUrl(c.imageUrl))}" alt="${esc(c.name)} 的形象图" loading="lazy">` : `<span class="char-avatar char-initial">${esc(charInitial(c.name))}</span>`}
          <span class="char-info"><span class="char-name">${esc(c.name)} <span class="tag">${esc(c.role || '人物')}</span></span><span class="char-line">${esc(c.short || c.identity || '')}</span>${asArray(c.traits).length ? `<span class="char-traits">${c.traits.slice(0, 3).map((t) => `<span class="tag accent">${esc(t)}</span>`).join('')}</span>` : ''}<span class="char-role-line">${icon('pen')} ${esc(c.plotFunction || c.role || '—')}</span></span>
        </button>`).join('')}</div>`}`;
  }

  function outlinePanelHtml() {
    if (!st.outline) {
      return `<div class="studio-side-empty">${icon('list')}<p>还没有大纲。<br>在中间点击「生成大纲」后，这里会展示故事设定与分卷分章。</p>${st.outlineBusy ? '<span class="tiny muted"><span class="spinner sm"></span> 正在生成…</span>' : ''}</div>`;
    }
    const o = st.outline; const confirmed = autoConfirmed();
    const sc = o.storyCore || {}; const mp = o.mainPlot || {};
    const chaptersTotal = asArray(o.volumes).reduce((n, v) => n + asArray(v.chapters).length, 0);
    return `<div class="right-tools">
        <span class="tag ${confirmed ? 'ok' : 'warn'}">${confirmed ? `${icon('check')} 大纲已确认` : '大纲待确认'}</span>
        <div class="row gap-6 wrap">
          ${!confirmed ? `<button type="button" class="btn primary sm" data-studio-action="confirm-outline">${icon('check')} 确认大纲</button>` : ''}
          <button type="button" class="btn secondary sm" data-studio-action="outline-edit" ${st.autoWrite?.active ? 'disabled' : ''}>${icon('edit')} 编辑大纲</button>
        </div>
      </div>
      <div class="outline-summary">
        <div class="field"><div class="f-label">核心卖点 / 一句话</div><div class="outline-text">${esc(sc.logline || '—')}</div></div>
        <div class="outline-fields"><div class="field"><div class="f-label">主题</div><div class="outline-text">${esc(sc.theme || '—')}</div></div><div class="field"><div class="f-label">钩子</div><div class="outline-text">${esc(sc.hook || '—')}</div></div></div>
        <details class="ev"><summary>主线节拍（${asArray(Object.keys(mp)).length} 项）</summary><div class="outline-beats">${[['inciting', '激励事件'], ['turn1', '转折一'], ['midpoint', '中点'], ['turn2', '转折二'], ['climax', '高潮'], ['ending', '结局']].map(([k, l]) => `<div><b>${l}：</b>${esc(mp[k] || '—')}</div>`).join('')}</div></details>
        ${asArray(o.foreshadowing).length ? `<details class="ev"><summary>伏笔（${o.foreshadowing.length}）</summary><ul class="ev-list">${o.foreshadowing.map((f) => `<li><span class="ev-text">${esc(f.content)}</span><span class="ev-src">埋设：${esc(f.setup || '—')} · 回收：${esc(f.reveal || '—')} · ${esc(f.status || '')}</span></li>`).join('')}</ul></details>` : ''}
      </div>
      <div class="outline-vols">
        <div class="f-label">分卷分章 <span class="opt">${asArray(o.volumes).length} 卷 · ${chaptersTotal} 章 · 点击跳转</span></div>
        ${asArray(o.volumes).map((v) => `<div class="outline-vol"><div class="outline-vol-title">${esc(v.title || '正文')}</div>${asArray(v.chapters).map((c) => {
      const full = chapterById(c.id) || {}; const status = full.status || 'pending';
      return `<button type="button" class="outline-ch-row" data-studio-action="open-chapter" data-id="${esc(c.id)}"><span class="ch-no">${String((Number(c.index) || 0) + 1).padStart(2, '0')}</span><span class="grow"><b>${esc(c.title || '')}</b><span class="tiny muted outline-goal">${esc(c.goal || '')}</span></span><span class="tag st-${status}">${STATUS_LABEL[status] || status}</span></button>`;
    }).join('')}</div>`).join('')}
      </div>
      ${!confirmed ? `<div class="field-note">${st.project.pacing === 'collab' ? '人机协作模式：确认大纲后才能逐章写作；编辑大纲后需要重新确认。' : '全自动连写模式：确认大纲后可在对话区点击「开始全自动连写」。'}</div>` : ''}`;
  }

  function biblePanelHtml() {
    const d = st.bibleDraft;
    if (!d) return `<div class="studio-side-empty">${icon('book-open')}<p>还没有故事圣经。<br>生成大纲后会自动初始化人物、世界、伏笔与时间线。</p></div>`;
    const chars = asArray(d.characters); const world = d.world || {}; const timeline = asArray(d.timeline); const fores = asArray(d.foreshadowing);
    // v0.5.0：故事圣经字段全部改为单列纵向（标签一行、控件一行），不再多列硬挤
    const bf = (label, control) => `<label class="bfield"><span class="bfield-label">${esc(label)}</span>${control}</label>`;
    return `<div class="right-tools"><span class="tiny muted">可直接编辑人物 / 世界 / 时间线 / 伏笔；或让 AI 按全部已写章节全量更新摘要与故事圣经（固定格式解析，失败不落盘）。</span><div class="row gap-8 wrap">
        <button type="button" class="btn primary sm" data-studio-action="bible-full-update" ${st.bibleFull?.active || st.bibleBusy || st.autoWrite?.active || st.outlineBusy || st.savingBible ? 'disabled' : ''}>${st.bibleFull?.active ? '<span class="spinner sm"></span> 更新中…' : `${icon('refresh')} 更新故事圣经与摘要`}</button>
        <button type="button" class="btn secondary sm" data-studio-action="update-bible" ${st.bibleBusy || st.autoWrite?.active ? 'disabled' : ''}>${st.bibleBusy ? '<span class="spinner sm"></span> 更新中…' : `${icon('refresh')} 根据最新章节更新`}</button>
        <button type="button" class="btn primary sm" data-studio-action="save-bible" ${st.savingBible || st.autoWrite?.active ? 'disabled' : ''}>${st.savingBible ? '<span class="spinner sm"></span>' : icon('check')} 保存故事圣经</button>
      </div></div>
      ${st.autoWrite?.active ? '<div class="field-note warn">全自动连写进行中：暂不能手动更新故事圣经（可暂停并等当前章完成，或取消连写后再改）。</div>' : ''}
      ${st.bibleFull?.active ? `<div class="field-note">${esc(st.bibleFull.message || '正在全量更新故事圣经与摘要…')}（${Math.max(0, Math.min(100, Number(st.bibleFull.progress) || 0))}%）</div>` : ''}
      ${st.bibleFull && !st.bibleFull.active && st.bibleFull.error ? `<div class="field-note warn" role="alert">更新失败（旧数据未改动）：${esc(st.bibleFull.error)}</div>` : ''}
      <div class="bible-section"><div class="bible-head"><b>人物（${chars.length}）</b><button type="button" class="btn ghost sm" data-studio-action="bible-add-char">${icon('plus')} 添加人物</button></div>
        ${chars.length === 0 ? '<div class="tiny muted">暂无人物</div>' : chars.map((c, i) => `<div class="bible-card">
          ${bf('姓名', `<input class="input" data-bible-kind="character" data-index="${i}" data-field="name" value="${esc(c.name || '')}" placeholder="姓名" aria-label="人物姓名">`)}
          ${bf('定位 / 身份', `<input class="input" data-bible-kind="character" data-index="${i}" data-field="role" value="${esc(c.role || '')}" placeholder="例如：主角 / 反派 / 引路人" aria-label="人物定位">`)}
          ${bf('身份', `<input class="input" data-bible-kind="character" data-index="${i}" data-field="identity" value="${esc(c.identity || '')}" placeholder="身份" aria-label="人物身份">`)}
          ${bf('当前状态', `<input class="input" data-bible-kind="character" data-index="${i}" data-field="currentState" value="${esc(c.currentState || '')}" placeholder="当前状态" aria-label="当前状态">`)}
          ${bf('口癖', `<input class="input" data-bible-kind="character" data-index="${i}" data-field="speechTics" value="${esc(c.speechTics || '')}" placeholder="例如：话少、爱用「行吧」" aria-label="人物口癖">`)}
          ${bf('口吻对话示范（每行一句，最多 3 句）', `<textarea class="input" rows="3" data-bible-kind="character" data-index="${i}" data-field="speechExamples" placeholder="「行吧。」&#10;「……随你。」" aria-label="人物口吻对话示范">${esc(asArray(c.speechExamples).join('\n'))}</textarea>`)}
          ${bf('禁用腔调（可选）', `<input class="input" data-bible-kind="character" data-index="${i}" data-field="speechAvoid" value="${esc(c.speechAvoid || '')}" placeholder="例如：不说网络热词/文言腔" aria-label="人物禁用腔调">`)}
          ${bf('一句话简介', `<textarea class="input" rows="2" data-bible-kind="character" data-index="${i}" data-field="short" placeholder="一句话简介" aria-label="人物简介">${esc(c.short || '')}</textarea>`)}
          ${bf('详细设定', `<textarea class="input" rows="3" data-bible-kind="character" data-index="${i}" data-field="detailed" placeholder="详细设定（性格、经历、目标…）" aria-label="人物详述">${esc(c.detailed || '')}</textarea>`)}
          <div class="row between u-mt8"><span class="tiny muted">出场：${esc(asArray(c.appearIn).join('、') || '—')}</span><button type="button" class="icon-btn sm" data-studio-action="bible-del-char" data-index="${i}" title="删除人物" aria-label="删除人物">${icon('trash')}</button></div>
        </div>`).join('')}</div>
      <div class="bible-section"><div class="bible-head"><b>世界设定</b></div>
        <div class="bible-card">
          ${bf('时代 / 背景', `<input class="input" data-bible-world="era" value="${esc(world.era || '')}" placeholder="时代 / 背景" aria-label="时代背景">`)}
          ${bf('力量体系 / 特殊规则', `<input class="input" data-bible-world="powerSystem" value="${esc(world.powerSystem || '')}" placeholder="力量体系 / 特殊规则" aria-label="力量体系">`)}
          ${bf('世界规则（每行一条）', `<textarea class="input" rows="4" data-bible-world="rules" placeholder="世界规则（每行一条）" aria-label="世界规则">${esc(asArray(world.rules).join('\n'))}</textarea>`)}
        </div>
      </div>
      <div class="bible-section"><div class="bible-head"><b>时间线（${timeline.length}）</b><button type="button" class="btn ghost sm" data-studio-action="bible-add-timeline">${icon('plus')} 添加事件</button></div>
        ${timeline.length === 0 ? '<div class="tiny muted">暂无时间线</div>' : timeline.map((t, i) => `<div class="bible-card bible-row-3">
          <div class="row between"><b class="tiny muted">事件 ${i + 1}</b><button type="button" class="icon-btn sm" data-studio-action="bible-del-timeline" data-index="${i}" title="删除事件" aria-label="删除事件">${icon('trash')}</button></div>
          ${bf('时间点', `<input class="input" data-bible-kind="timeline" data-index="${i}" data-field="time" value="${esc(t.time || '')}" placeholder="时间点" aria-label="时间点">`)}
          ${bf('事件', `<input class="input" data-bible-kind="timeline" data-index="${i}" data-field="event" value="${esc(t.event || '')}" placeholder="事件" aria-label="事件">`)}
          ${bf('章节', `<input class="input" data-bible-kind="timeline" data-index="${i}" data-field="chapter" value="${esc(t.chapter || '')}" placeholder="章节" aria-label="章节">`)}
        </div>`).join('')}</div>
      <div class="bible-section"><div class="bible-head"><b>伏笔（${fores.length}）</b><button type="button" class="btn ghost sm" data-studio-action="bible-add-foreshadow">${icon('plus')} 添加伏笔</button></div>
        ${fores.length === 0 ? '<div class="tiny muted">暂无伏笔</div>' : fores.map((f, i) => `<div class="bible-card">
          <div class="row between"><b class="tiny muted">伏笔 ${i + 1}</b><button type="button" class="icon-btn sm" data-studio-action="bible-del-foreshadow" data-index="${i}" title="删除伏笔" aria-label="删除伏笔">${icon('trash')}</button></div>
          ${bf('伏笔内容', `<textarea class="input" rows="2" data-bible-kind="foreshadowing" data-index="${i}" data-field="content" placeholder="伏笔内容" aria-label="伏笔内容">${esc(f.content || '')}</textarea>`)}
          ${bf('埋设章节', `<input class="input" data-bible-kind="foreshadowing" data-index="${i}" data-field="setupChapter" value="${esc(f.setupChapter || '')}" placeholder="埋设章节" aria-label="埋设章节">`)}
          ${bf('回收章节', `<input class="input" data-bible-kind="foreshadowing" data-index="${i}" data-field="revealChapter" value="${esc(f.revealChapter || '')}" placeholder="回收章节" aria-label="回收章节">`)}
          ${bf('状态', `<select class="input" data-bible-kind="foreshadowing" data-index="${i}" data-field="status" aria-label="伏笔状态">${[['planned', '计划'], ['planted', '已埋设'], ['advanced', '推进中'], ['resolved', '已回收']].map(([k, l]) => `<option value="${k}" ${(f.status || 'planned') === k ? 'selected' : ''}>${l}</option>`).join('')}</select>`)}
        </div>`).join('')}</div>`;
  }

  // ------------------------------------------------------------------ 对话发送
  async function sendChat(rawMessage) {
    if (st.chatBusy) return;
    const message = String(rawMessage ?? st.chatDraft ?? '').trim();
    if (!message) { toast('请输入创作要求', 'warn'); return; }
    if (!st.outline) { toast('先生成大纲，再开始对话式创作', 'warn'); return; }
    if (message.length > 2000) { toast('单条要求不能超过 2000 字', 'warn'); return; }
    const override = chatOverridePayload(); // 仅本次消息有效，不落盘
    st.chatBusy = true; st.chatError = ''; st.chatDraft = ''; st.lastFailedMessage = message;
    if (!st.chapterView) renderCenter();
    try {
      const data = await api.post(`${base}/chat`, { message, action: 'auto', ...(override ? { override } : {}) });
      if (!isActive()) return;
      st.chatBusy = false; st.lastFailedMessage = null;
      resetChatOverrideState(false); // 发送成功后恢复默认
      if (data?.messages?.user) st.messages.push(data.messages.user);
      if (data?.messages?.assistant) st.messages.push(data.messages.assistant);
      await Promise.all([reloadChapters(), reloadOutlineBundle()]); // 章节状态/字数 + 圣经/人物可能因写后任务刷新
      if (st.chapterView) { await refreshOpenChapter(); }
      renderTop(); renderLeft(); renderRight(); renderCenter({ scrollTop: true });
      if (Array.isArray(data?.warnings) && data.warnings.length) toast(`模型提示：${data.warnings[0]}`, 'info');
    } catch (err) {
      if (!isActive()) return;
      st.chatBusy = false; st.chatError = errorText(err);
      renderCenter();
      toast(st.chatError, 'error');
    }
  }

  // ------------------------------------------------------------------ 大纲
  async function generateOutline() {
    if (st.outlineBusy) return;
    const instructions = String((st.outlineInstrDraft || container.querySelector('#outlineInstructions')?.value || '')).trim();
    if (instructions.length > 2000) { toast('额外要求不能超过 2000 字', 'warn'); return; }
    st.outlineError = ''; st.outlineBusy = { taskId: null, progress: 0, stage: 'starting', message: '' };
    renderCenter(); renderRight();
    let un = null;
    try {
      const data = await api.post(`${base}/outline/generate`, instructions ? { instructions } : {});
      if (!isActive()) return;
      const taskId = data.taskId || data.task?.id;
      st.outlineBusy = { taskId, progress: Number(data.task?.progress) || 0, stage: data.task?.stage || 'starting', message: '' };
      renderCenter();
      un = api.subscribeTask(taskId, {
        onTask(t) { if (!isActive()) return; st.outlineBusy = { taskId, progress: Number(t.progress) || 0, stage: t.stage || '', message: t.message || '' }; const c = container.querySelector('#studioCenter'); if (c && !st.chapterView) { renderCenter(); } },
        onDone: async (t) => { try { un?.(); } catch { /* ignore */ } unsubs.delete(un);
          if (!isActive()) return;
          st.outlineBusy = null;
          if (t.status === 'completed') {
            await reloadOutlineBundle(); renderTop(); renderLeft(); renderRight();
            if (!st.chapterView) renderCenter({ scrollTop: true });
            st.drawer = 'outline'; renderRight();
            const conf = autoConfirmed();
            toast(st.project.pacing === 'auto' ? (conf ? '大纲已生成并自动确认；可点击「开始全自动连写」' : '大纲已生成') : '大纲已生成；请在右侧查看、编辑并确认', 'success');
          } else {
            st.outlineError = t.error?.message || '大纲生成失败，请查看模型设置后重试'; renderCenter(); toast(st.outlineError, 'error');
          }
        },
        onError(err) { if (!isActive()) return; st.outlineBusy = null; st.outlineError = errorText(err); renderCenter(); toast(st.outlineError, 'error'); },
      });
      unsubs.add(un);
    } catch (err) {
      if (!isActive()) return;
      st.outlineBusy = null; st.outlineError = errorText(err);
      renderCenter(); renderRight(); toast(st.outlineError, 'error');
    }
  }

  async function confirmOutline() {
    if (!st.outline) return;
    try {
      const data = await api.post(`${base}/outline/confirm`, {});
      if (!isActive()) return;
      if (data?.outline) st.outline = data.outline;
      renderRight(); renderCenter();
      const startAuto = st.project.pacing === 'auto';
      toast(startAuto ? '大纲已确认，正在开始全自动连写…' : '大纲已确认，现在可以在对话里逐章写作了', 'success');
      if (startAuto) await startAutoWrite();
    } catch (err) { toast(errorText(err), 'error'); }
  }

  function openOutlineEditor() {
    if (!st.outline) return;
    const draft = { storyCore: clone(st.outline.storyCore || {}), mainPlot: clone(st.outline.mainPlot || {}), volumes: clone(asArray(st.outline.volumes)), foreshadowing: clone(asArray(st.outline.foreshadowing)) };
    if (draft.volumes.length === 0) draft.volumes.push({ title: '正文', chapters: [] });
    // v0.4.2：卷/章上限随作品计划章数放宽（至少 100 章/20 卷，不设固定 100 章上限；同时容纳既有大纲）
    const plannedForOutline = Number(st.project?.plannedChapters) || 0;
    const existingOutlineChapters = draft.volumes.reduce((n, v) => n + asArray(v.chapters).length, 0);
    const maxOutlineChapters = Math.max(100, plannedForOutline, existingOutlineChapters);
    const maxOutlineVolumes = Math.max(20, maxOutlineChapters, draft.volumes.length);
    let el = null; let err = ''; let saving = false;
    const html = () => {
      const coreFields = [['logline', '核心卖点 / 一句话'], ['theme', '主题'], ['hook', '钩子 / 卖点']];
      const beatFields = [['inciting', '激励事件'], ['turn1', '转折一'], ['midpoint', '中点'], ['turn2', '转折二'], ['climax', '高潮'], ['ending', '结局']];
      return `<div class="modal-head"><div><h2 class="modal-title">编辑大纲</h2><p class="modal-sub">可以修改故事设定、卷标题与章节；新增章节会出现在章节目录中（状态待写）。${st.project.pacing === 'collab' ? '保存后大纲会回到「待确认」，需要重新确认才能继续写作。' : '全自动连写模式下保存会自动确认大纲。'}</p></div><button type="button" class="icon-btn" data-ol-action="cancel" aria-label="关闭" ${saving ? 'disabled' : ''}>${icon('x')}</button></div>
        <div class="modal-body">
          ${err ? `<div class="import-error" role="alert">${icon('info')}<div><b>无法保存大纲</b><div>${esc(err)}</div></div></div>` : ''}
          <h3 class="ol-h">故事设定</h3>
          <div class="grid-2">${coreFields.map(([k, l]) => `<div class="field"><label class="f-label">${l} <span class="opt">≤300 字</span></label><textarea class="input" rows="2" data-ol-core="${k}" maxlength="300">${esc(draft.storyCore[k] || '')}</textarea></div>`).join('')}</div>
          <details class="wm-adv"><summary>主线节拍（六段）</summary><div class="grid-2 u-mt8">${beatFields.map(([k, l]) => `<div class="field"><label class="f-label">${l}</label><textarea class="input" rows="2" data-ol-beat="${k}" maxlength="500">${esc(draft.mainPlot[k] || '')}</textarea></div>`).join('')}</div></details>
          <h3 class="ol-h">分卷分章 <span class="tiny muted">每卷至少 1 章；上限随计划章数放宽（最多 ${maxOutlineVolumes} 卷 / ${maxOutlineChapters} 章）</span></h3>
          ${draft.volumes.map((v, vi) => `<div class="ol-vol" data-ol-vol-block="${vi}">
            <div class="row between gap-6"><input class="input" data-ol-vol="title" data-vi="${vi}" value="${esc(v.title || '')}" placeholder="卷标题" maxlength="80" aria-label="第 ${vi + 1} 卷标题"><button type="button" class="icon-btn sm" data-ol-action="del-volume" data-vi="${vi}" title="删除本卷" ${draft.volumes.length <= 1 ? 'disabled' : ''}>${icon('trash')}</button></div>
            ${asArray(v.chapters).map((c, ci) => `<div class="ol-chapter">
              <div class="row gap-6"><span class="ch-no">${String(ci + 1).padStart(2, '0')}</span><input class="input grow" data-ol-vi="${vi}" data-ol-ci="${ci}" data-ol-field="title" value="${esc(c.title || '')}" placeholder="章节标题" maxlength="120" aria-label="章节标题"><input class="input ol-words" type="number" min="100" max="10000" step="100" data-ol-vi="${vi}" data-ol-ci="${ci}" data-ol-field="targetWords" value="${esc(c.targetWords || 2500)}" aria-label="目标字数"><button type="button" class="icon-btn sm" data-ol-action="del-chapter" data-vi="${vi}" data-ci="${ci}" title="删除本章" aria-label="删除本章">${icon('trash')}</button></div>
              <textarea class="input u-mt8" rows="2" data-ol-vi="${vi}" data-ol-ci="${ci}" data-ol-field="goal" placeholder="本章目标 / 冲突" maxlength="500" aria-label="本章目标">${esc(c.goal || '')}</textarea>
              <div class="grid-2 u-mt8"><input class="input" data-ol-vi="${vi}" data-ol-ci="${ci}" data-ol-field="keyEvent" value="${esc(c.keyEvent || '')}" placeholder="关键事件 / 爽点" maxlength="300" aria-label="关键事件"><input class="input" data-ol-vi="${vi}" data-ol-ci="${ci}" data-ol-field="endHook" value="${esc(c.endHook || '')}" placeholder="章末钩子" maxlength="300" aria-label="章末钩子"></div>
            </div>`).join('') || '<div class="tiny muted">这一卷还没有章节，点击下方添加。</div>'}
            <button type="button" class="btn ghost sm" data-ol-action="add-chapter" data-vi="${vi}">${icon('plus')} 在本卷添加章节</button>
          </div>`).join('')}
          <button type="button" class="btn secondary sm" data-ol-action="add-volume" ${draft.volumes.length >= maxOutlineVolumes ? 'disabled' : ''}>${icon('plus')} 添加一卷</button>
        </div>
        <div class="modal-foot"><button type="button" class="btn ghost" data-ol-action="cancel" ${saving ? 'disabled' : ''}>取消</button><button type="button" class="btn primary" data-ol-action="save" ${saving ? 'disabled' : ''}>${saving ? '<span class="spinner sm"></span> 保存中…' : `${icon('check')} 保存大纲`}</button></div>`;
    };
    const paint = () => { if (el) el.innerHTML = html(); };
    openModal({
      className: 'modal-wide modal-outline', ariaLabel: '编辑大纲', html: html(),
      onMount(node) {
        el = node;
        node.addEventListener('input', (ev) => {
          const t = ev.target;
          if (t.dataset.olCore) { draft.storyCore[t.dataset.olCore] = t.value; return; }
          if (t.dataset.olBeat) { draft.mainPlot[t.dataset.olBeat] = t.value; return; }
          if (t.dataset.olVol === 'title') { draft.volumes[Number(t.dataset.vi)].title = t.value; return; }
          if (t.dataset.olField !== undefined) { const v = draft.volumes[Number(t.dataset.olVi)]; const c = v?.chapters[Number(t.dataset.olCi)]; if (c) c[t.dataset.olField] = t.value; }
        });
        node.addEventListener('click', async (ev) => {
          const btn = ev.target.closest('[data-ol-action]'); if (!btn || btn.disabled) return;
          const action = btn.dataset.olAction; const vi = Number(btn.dataset.vi); const ci = Number(btn.dataset.ci);
          if (action === 'cancel') { if (!saving) closeModal(); return; }
          if (action === 'add-chapter') { const curTotal = draft.volumes.reduce((n, v) => n + asArray(v.chapters).length, 0); if (curTotal >= maxOutlineChapters) { toast(`章节总数不能超过 ${maxOutlineChapters} 章`, 'warn'); return; } if (draft.volumes[vi]) draft.volumes[vi].chapters.push({ title: '', goal: '', keyEvent: '', endHook: '', targetWords: Number(st.project.chapterLength) || 2500 }); paint(); return; }
          if (action === 'del-chapter') { const v = draft.volumes[vi]; if (v && v.chapters.length > 1) v.chapters.splice(ci, 1); else { toast('每一卷至少保留 1 章', 'warn'); } paint(); return; }
          if (action === 'add-volume') { if (draft.volumes.length < maxOutlineVolumes) { draft.volumes.push({ title: `第 ${draft.volumes.length + 1} 卷`, chapters: [{ title: '', goal: '', keyEvent: '', endHook: '', targetWords: Number(st.project.chapterLength) || 2500 }] }); paint(); } return; }
          if (action === 'del-volume') { if (draft.volumes.length <= 1) return; draft.volumes.splice(vi, 1); paint(); return; }
          if (action === 'save') {
            if (saving) return; err = '';
            const total = draft.volumes.reduce((n, v) => n + v.chapters.length, 0);
            if (draft.volumes.length === 0 || draft.volumes.length > maxOutlineVolumes) { err = `卷数需在 1~${maxOutlineVolumes} 之间。`; paint(); return; }
            if (total === 0 || total > maxOutlineChapters) { err = `章节总数不能超过 ${maxOutlineChapters} 章。`; paint(); return; }
            for (let i = 0; i < draft.volumes.length; i++) { const v = draft.volumes[i]; if (!String(v.title || '').trim()) { err = `第 ${i + 1} 卷缺少卷标题。`; paint(); return; } if (v.chapters.length === 0) { err = `第 ${i + 1} 卷至少需要 1 章。`; paint(); return; } for (const c of v.chapters) { if (!String(c.title || '').trim()) { err = '章节标题不能为空。'; paint(); return; } const tw = Number(c.targetWords); if (!Number.isFinite(tw) || tw < 100 || tw > 10000) { err = '目标字数需在 100~10000 之间。'; paint(); return; } } }
            saving = true; paint();
            try {
              const payload = {
                storyCore: draft.storyCore, mainPlot: draft.mainPlot,
                volumes: draft.volumes.map((v) => ({ id: v.id, title: String(v.title || '').trim(), chapters: v.chapters.map((c) => ({ id: c.id, title: String(c.title || '').trim(), goal: String(c.goal || '').slice(0, 500), keyEvent: String(c.keyEvent || '').slice(0, 300), endHook: String(c.endHook || '').slice(0, 300), targetWords: Number(c.targetWords) })) })),
                foreshadowing: draft.foreshadowing,
              };
              const data = await api.put(`${base}/outline`, payload);
              saving = false; closeModal();
              await reloadOutlineBundle();
              renderTop(); renderLeft(); renderRight(); renderCenter();
              toast(st.project.pacing === 'auto' ? '大纲已保存并自动确认' : '大纲已保存；请在右侧重新确认大纲', 'success');
            } catch (e) { saving = false; err = errorText(e); paint(); }
          }
        });
      },
      onClose() { el = null; },
    });
  }

  // ------------------------------------------------------------------ 人物图鉴
  async function extractCharacters() {
    if (st.charExtractBusy) return;
    st.charExtractBusy = true; renderRight();
    try {
      const data = await api.post(`${base}/characters/extract`, {});
      st.characters = asArray(data?.characters);
      await reloadOutlineBundle();
      renderRight();
      toast(`人物图鉴已刷新：新增 ${asArray(data?.added).length} 人，更新 ${asArray(data?.updated).length} 人`, 'success');
    } catch (err) { toast(errorText(err), 'error'); }
    st.charExtractBusy = false; renderRight();
  }

  function openCharacterModal(characterId) {
    let el = null; let detail = null; let err = ''; let busy = null; let promptText = ''; let loadErr = '';
    // 里程碑 5：人物形象图统一走画图工坊流程 —— 画面情节描述（可改）+ 画风 → 作为该人物形象图并进入同一图库
    let sceneText = ''; let sceneBusy = false;
    let imageOverrideVal = ''; // 本次生图临时切换（仅本次有效，不改默认任务分配）
    let stylePresetId = st.project?.artStyle?.presetId || '';
    let stylePrompt = st.project?.artStyle?.stylePrompt || '';
    const artPresets = []; let presetsLoaded = false;
    const html = () => {
      if (loadErr) return `<div class="modal-head"><div><h2 class="modal-title">人物详情</h2></div><button type="button" class="icon-btn" data-char-action="close" aria-label="关闭">${icon('x')}</button></div><div class="modal-body"><div class="import-error" role="alert">${icon('info')}<div><b>加载失败</b><div>${esc(loadErr)}</div></div></div><div class="row wrap justify-center"><button type="button" class="btn secondary" data-char-action="reload">${icon('refresh')} 重试</button></div></div>`;
      if (!detail) return '<div class="modal-loading"><span class="spinner"></span> 正在读取人物详情…</div>';
      const c = detail.character; const apps = asArray(detail.appearances); const hist = asArray(c.imageHistory);
      const img = c.imageUrl ? `<img class="char-portrait" src="${esc(api.mediaUrl(c.imageUrl))}" alt="${esc(c.name)} 的形象图">` : `<div class="char-portrait char-portrait-empty"><span class="char-avatar char-initial lg">${esc(charInitial(c.name))}</span><span class="tiny muted">还没有形象图</span></div>`;
      const disabled = busy ? 'disabled' : '';
      const styleOptions = `<option value="">不选预设（只用自定义提示词）</option>${artPresets.map((p) => `<option value="${esc(p.id)}" ${stylePresetId === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}`;
      return `<div class="modal-head"><div><h2 class="modal-title">${esc(c.name)} <span class="tag">${esc(c.role || '人物')}</span></h2><p class="modal-sub">${esc(c.identity || '')} ${c.short ? `· ${esc(c.short)}` : ''}</p></div><button type="button" class="icon-btn" data-char-action="close" aria-label="关闭" ${disabled}>${icon('x')}</button></div>
        <div class="modal-body char-detail-grid">
          <div class="char-portrait-col">
            ${img}
            ${err ? `<div class="import-error" role="alert">${icon('info')}<div>${esc(err)}</div></div>` : ''}
            <div class="field u-mt8"><label class="f-label" for="charPrompt">补充想法 <span class="opt">可选 · ≤500 字（用于生成画面情节描述）</span></label><textarea id="charPrompt" class="input" rows="2" maxlength="500" placeholder="例如：站在雾港码头，灰蓝大衣，回头看向镜头" ${disabled}>${esc(promptText)}</textarea></div>
            <div class="row gap-6 wrap align-center"><button type="button" class="btn secondary sm" data-char-action="gen-scene" ${busy || sceneBusy ? 'disabled' : ''}>${sceneBusy ? '<span class="spinner sm"></span> 生成中…' : `${icon('sparkles')} 生成画面情节描述`}</button><span class="tiny muted">基于人物设定 + 补充想法，生成后可修改</span></div>
            <div class="field u-mt8"><label class="f-label" for="charScene">画面情节描述 <span class="opt">可编辑 · 留空时生成形象图会自动先写一段</span></label><textarea id="charScene" class="input" rows="3" maxlength="1200" placeholder="例如：林晚站在雾港邮局柜台后，午后斜阳落在旧钟上，神情克制" ${disabled}>${esc(sceneText)}</textarea></div>
            <div class="field"><label class="f-label" for="charStylePreset">画风预设</label><select id="charStylePreset" class="input" ${disabled}>${styleOptions}</select></div>
            <div class="field"><label class="f-label" for="charStylePrompt">画风提示词 <span class="opt">可选 · 用户提示词优先级最高</span></label><input id="charStylePrompt" class="input" type="text" maxlength="500" value="${esc(stylePrompt)}" placeholder="可自由改写/追加画风提示词（如：国风二次元，青蓝色调）" ${disabled}></div>
            <div class="field"><label class="f-label" for="charImageModel">本次生图模型 <span class="opt">仅本次有效 · 只列 image 能力模型</span></label><select id="charImageModel" class="input" ${disabled}><option value="">默认（按任务分配）</option>${capModels('image').map((m) => `<option value="${esc(m.channelId + '|' + m.model)}" ${imageOverrideVal === m.channelId + '|' + m.model ? 'selected' : ''}>${esc(m.model)} · ${esc(m.channelName)}</option>`).join('')}</select></div>
            <div class="row gap-6 wrap">
              <button type="button" class="btn primary sm" data-char-action="generate" ${disabled}>${busy === 'generate' ? '<span class="spinner sm"></span> 正在生成形象图…' : `${icon('sparkles')} 生成形象图`}</button>
              <input type="file" id="charUpload" accept="image/png,image/jpeg,image/webp" hidden ${disabled}>
              <button type="button" class="btn secondary sm" data-char-action="pick-upload" ${disabled}>${busy === 'upload' ? '<span class="spinner sm"></span> 上传中…' : `${icon('upload')} 上传本地图片`}</button>
            </div>
            <div class="field-note">「生成形象图」按上面可编辑的画面情节描述 + 画风，通过画图模型（设置 → 画图模型，预设硅基流动）生成；结果会设为该人物当前形象图并进入同一项目图片库。上传仅支持 PNG/JPG/WEBP。默认画风可在「画图工坊」设置。</div>
            ${hist.length > 1 ? `<div class="f-label u-mt8">历史形象图（${hist.length}）</div><div class="char-history">${hist.slice().reverse().map((h) => `<img src="${esc(api.mediaUrl(h.url || `/api/v1/projects/${encodeURIComponent(pid)}/media/${encodeURIComponent(h.fileName || '')}`))}" alt="历史形象图" loading="lazy">`).join('')}</div>` : ''}
          </div>
          <div class="char-info-col">
            <div class="char-meta-grid"><div><span class="k">身份</span><span>${esc(c.identity || '—')}</span></div><div><span class="k">定位</span><span>${esc(c.role || '—')}</span></div><div><span class="k">性格</span><span>${esc(asArray(c.traits).join('、') || '—')}</span></div><div><span class="k">剧情作用</span><span>${esc(c.plotFunction || '—')}</span></div><div><span class="k">当前状态</span><span>${esc(c.currentState || '—')}</span></div></div>
            <div class="f-label u-mt8">详细设定</div><div class="char-text">${esc(c.detailed || c.short || '—')}</div>
            ${(c.speechTics || asArray(c.speechExamples).length || c.speechAvoid) ? `<div class="f-label u-mt8">口吻设定</div><div class="char-text">${[c.speechTics ? `口癖：${esc(c.speechTics)}` : '', asArray(c.speechExamples).length ? `口吻示范：${c.speechExamples.map((x) => `「${esc(x)}」`).join(' ')}` : '', c.speechAvoid ? `禁用腔调：${esc(c.speechAvoid)}` : ''].filter(Boolean).join('<br>')}</div>` : ''}
            ${asArray(c.relations).length ? `<div class="f-label u-mt8">人物关系</div><div class="char-text">${c.relations.map((r) => `${esc(r.with || '')}：${esc(r.relation || '')}`).join('；')}</div>` : ''}
            <div class="f-label u-mt8">出场情节（${apps.length}）</div>
            ${apps.length === 0 ? '<div class="tiny muted">还没有在已写章节中出场。</div>' : apps.map((a) => `<div class="char-appear"><b>第 ${(Number(a.index) || 0) + 1} 章 ${esc(a.title || '')}</b><p>${esc(a.excerpt || '')}</p></div>`).join('')}
          </div>
        </div>
        <div class="modal-foot"><button type="button" class="btn ghost" data-char-action="close" ${disabled}>关闭</button></div>`;
    };
    const paint = () => { if (el) el.innerHTML = html(); };
    const load = async () => {
      loadErr = '';
      try { detail = await api.get(`${base}/characters/${encodeURIComponent(characterId)}`); } catch (e) { loadErr = errorText(e); }
      if (!presetsLoaded) {
        try { const p = await api.get('/art/style-presets'); presetsLoaded = true; for (const x of asArray(p?.presets)) artPresets.push(x); } catch { /* 预设加载失败不影响手写提示词 */ }
      }
      paint();
    };
    openModal({
      className: 'modal-wide modal-character', ariaLabel: '人物详情', html: '<div class="modal-loading"><span class="spinner"></span> 正在读取人物详情…</div>',
      onMount(node) {
        el = node;
        node.addEventListener('input', (ev) => {
          const id = ev.target.id;
          if (id === 'charPrompt') promptText = ev.target.value;
          else if (id === 'charScene') sceneText = ev.target.value;
          else if (id === 'charStylePrompt') stylePrompt = ev.target.value;
        });
        node.addEventListener('change', async (ev) => {
          if (ev.target.id === 'charStylePreset') { stylePresetId = ev.target.value; return; }
          if (ev.target.id === 'charImageModel') { imageOverrideVal = ev.target.value; return; }
          if (ev.target.id !== 'charUpload') return;
          const file = ev.target.files?.[0]; ev.target.value = '';
          if (!file || busy) return;
          busy = 'upload'; err = ''; paint();
          try {
            const fd = new FormData(); fd.append('file', file, file.name || 'image');
            await api.upload(`${base}/characters/${encodeURIComponent(characterId)}/image/upload`, fd);
            await Promise.all([reloadCharacters(), reloadImages()]);
            busy = null; await load(); renderRight(); toast('已上传并设为人物形象图（已进入项目图片库）', 'success');
          } catch (e) { busy = null; err = errorText(e); paint(); toast(err, 'error'); }
        });
        node.addEventListener('click', async (ev) => {
          const btn = ev.target.closest('[data-char-action]'); if (!btn || btn.disabled) return;
          const action = btn.dataset.charAction;
          if (action === 'close') { if (!busy) closeModal(); return; }
          if (action === 'reload') { load(); return; }
          if (action === 'pick-upload') { el?.querySelector('#charUpload')?.click(); return; }
          if (action === 'gen-scene') {
            if (busy || sceneBusy) return;
            sceneBusy = true; err = ''; paint();
            try {
              const payload = { characterId, ...(promptText.trim() ? { hint: promptText.trim().slice(0, 900) } : {}) };
              const r = await api.post(`${base}/scene-description`, payload);
              sceneText = r.sceneDescription || '';
              sceneBusy = false; paint();
              toast('画面情节描述已生成，可修改后再点「生成形象图」', 'success');
            } catch (e) { sceneBusy = false; err = errorText(e); paint(); toast(err, 'error'); }
            return;
          }
          if (action === 'generate') {
            if (busy) return; busy = 'generate'; err = ''; paint();
            try {
              // 没有画面情节描述时：先让文本模型写一段（随后即可作为可编辑描述出图）
              if (!sceneText.trim()) {
                const payload = { characterId, ...(promptText.trim() ? { hint: promptText.trim().slice(0, 900) } : {}) };
                const r = await api.post(`${base}/scene-description`, payload);
                sceneText = r.sceneDescription || '';
              }
              const ov = parseModelVal(imageOverrideVal);
              await api.post(`${base}/images/generate`, {
                characterId, asPortrait: true, sceneDescription: sceneText.trim(),
                stylePreset: stylePresetId || null, stylePrompt: String(stylePrompt || '').trim(), aspect: 'portrait',
                ...(ov.channelId && ov.model ? { override: { channelId: ov.channelId, model: ov.model } } : {}),
              });
              imageOverrideVal = ''; // 仅本次有效
              await Promise.all([reloadCharacters(), reloadImages()]);
              busy = null; await load(); renderRight();
              toast('形象图已生成并设为人物形象图（已进入项目图片库）', 'success');
            } catch (e) { busy = null; err = errorText(e); paint(); toast(err, 'error'); }
          }
        });
      },
      onClose() { el = null; },
    });
    load();
  }

  // ------------------------------------------------------------------ 故事圣经保存 / 更新
  async function saveBible() {
    if (st.savingBible || st.autoWrite?.active) return;
    const d = st.bibleDraft || {};
    st.savingBible = true; renderRight();
    try {
      const payload = {
        characters: asArray(d.characters).filter((c) => String(c.name || '').trim() || String(c.role || '').trim() || String(c.detailed || '').trim() || String(c.short || '').trim()),
        world: { era: d.world?.era || '', powerSystem: d.world?.powerSystem || '', rules: asArray(d.world?.rules).map((x) => String(x).trim()).filter(Boolean), entries: asArray(d.world?.entries) },
        timeline: asArray(d.timeline), foreshadowing: asArray(d.foreshadowing),
      };
      const data = await api.put(`${base}/story-bible`, payload);
      st.bible = data.storyBible; st.bibleDraft = clone(st.bible);
      await Promise.all([reloadCharacters(), reloadChapters()]);
      st.savingBible = false; renderRight(); renderLeft(); toast('故事圣经已保存', 'success');
    } catch (e) { st.savingBible = false; renderRight(); toast(errorText(e), 'error'); }
  }

  async function startBibleFullUpdate() {
    if (st.bibleFull?.active || st.bibleBusy || st.autoWrite?.active || st.outlineBusy) return;
    st.bibleFull = { active: true, taskId: null, status: 'starting', progress: 0, message: '准备全量更新故事圣经与摘要…', error: '' };
    renderRight();
    try {
      const r = await api.post(base + '/story-bible/full-update', {});
      if (!isActive()) return;
      const taskId = r?.taskId || r?.task?.id;
      if (!taskId) throw new Error('未能创建更新任务');
      st.bibleFull = { ...st.bibleFull, taskId, status: r.status || 'queued' };
      renderRight();
      let un = null;
      un = api.subscribeTask(taskId, {
        onTask(t) { if (!isActive()) return; st.bibleFull = { ...st.bibleFull, active: true, status: t.status, progress: Number(t.progress) || 0, message: t.message || st.bibleFull.message, error: '' }; renderRight(); },
        onDone: async (t) => {
          try { un?.(); } catch { /* ignore */ } unsubs.delete(un);
          if (!isActive()) return;
          if (t && t.status === 'completed') {
            st.bibleFull = { ...st.bibleFull, active: false, status: 'completed', progress: 100, message: '已更新', error: '' };
            await reloadOutlineBundle(); await reloadChapters();
            renderRight(); renderLeft();
            if (st.chapterView) await refreshOpenChapter(); else renderCenter();
            toast('故事圣经与摘要已全量更新', 'success');
          } else {
            const msg = t?.error?.message || '更新失败（旧数据未改动）';
            st.bibleFull = { ...st.bibleFull, active: false, status: t?.status || 'failed', error: msg };
            renderRight();
            toast(msg, 'error');
          }
        },
        onError: (err) => { try { un?.(); } catch { /* ignore */ } unsubs.delete(un); if (!isActive()) return; st.bibleFull = { ...st.bibleFull, active: false, error: errorText(err) }; renderRight(); toast(errorText(err), 'error'); },
      });
      unsubs.add(un);
    } catch (e) {
      if (!isActive()) return;
      st.bibleFull = { active: false, error: errorText(e) };
      renderRight();
      toast(errorText(e), 'error');
    }
  }

  async function updateBibleFromChapter() {
    if (st.bibleBusy || st.autoWrite?.active) return;
    st.bibleBusy = true; renderRight();
    try {
      const data = await api.post(`${base}/story-bible/update`, {});
      if (data?.storyBible) { st.bible = data.storyBible; st.bibleDraft = clone(st.bible); }
      await Promise.all([reloadCharacters(), reloadChapters()]);
      st.bibleBusy = false; renderRight(); renderLeft();
      toast(`故事圣经已更新（${asArray(data?.changes).length} 项变更${data?.chapterNumber ? ` · 第 ${data.chapterNumber} 章` : ''}）`, 'success');
    } catch (e) { st.bibleBusy = false; renderRight(); toast(errorText(e), 'error'); }
  }

  function mutateBibleDraft(fn) { if (!st.bibleDraft) return; fn(st.bibleDraft); renderRight(); }

  // ------------------------------------------------------------------ 全自动连写
  function queueActive(q) { return Boolean(q && (q.running || (Array.isArray(q.pending) && q.pending.length))); }
  function isChapterChecking(id) { const q = st.consistencyQueue || {}; return Boolean((q.running && q.running.chapterId === id) || (Array.isArray(q.pending) && q.pending.includes(id))); }
  function stopConsistencyPolling() { if (st.consistencyPollTimer) { clearInterval(st.consistencyPollTimer); st.consistencyPollTimer = null; } }
  async function reloadConsistencyQueue(render = true) {
    const q = await api.get(base + '/consistency-queue').catch(() => null);
    if (!isActive() || !q) return null;
    const before = JSON.stringify([st.consistencyQueue?.running?.chapterId || null, st.consistencyQueue?.pending || []]);
    st.consistencyQueue = q;
    const after = JSON.stringify([q.running?.chapterId || null, q.pending || []]);
    if (render && before !== after) {
      await reloadChapters(); renderLeft(); renderRight();
      if (st.chapterView && st.chapterView.mode !== 'edit') await refreshOpenChapter();
    }
    return q;
  }
  function startConsistencyPolling() {
    if (st.consistencyPollTimer) return;
    st.consistencyPollTimer = setInterval(async () => {
      if (!isActive()) { stopConsistencyPolling(); return; }
      const q = await reloadConsistencyQueue(true);
      if (!isActive()) return;
      if (!queueActive(q)) {
        stopConsistencyPolling();
        await reloadChapters(); renderLeft(); renderRight();
        if (st.chapterView && st.chapterView.mode !== 'edit') await refreshOpenChapter();
        else if (st.chapterView) renderCenter();
      }
    }, 1500);
  }
  function stopAutoPolling() { if (st.autoPollTimer) { clearInterval(st.autoPollTimer); st.autoPollTimer = null; } }
  function startAutoPolling() {
    stopAutoPolling();
    if (!st.autoWrite?.active) return;
    st.autoPollTimer = setInterval(async () => {
      if (!isActive()) { stopAutoPolling(); return; }
      try {
        const aw = await api.get(`${base}/auto-write`);
        if (!isActive()) return;
        const wasActive = Boolean(st.autoWrite?.active);
        const pollKey = (x) => `${x?.currentChapterId || ''}|${x?.paused ? 1 : 0}|${x?.cancelling ? 1 : 0}|${Number(x?.batchWritten) || 0}|${x?.stopReason || ''}|${x?.afterChapterAction || ''}`;
        const prevKey = pollKey(st.autoWrite);
        st.autoWrite = aw; st.autoTask = aw?.task || st.autoTask;
        const nextKey = pollKey(aw);
        if (wasActive && !aw.active) {
          stopAutoPolling();
          await Promise.all([reloadOutlineBundle(), reloadMessages(), reloadImages()]);
          const cqEnd = await reloadConsistencyQueue(false);
          if (st.chapterView) await refreshOpenChapter();
          renderTop(); renderLeft(); renderRight(); renderCenter();
          if (queueActive(cqEnd)) startConsistencyPolling();
          const sr = aw.stopReason || aw.result?.stopReason || '';
          if (aw.interrupted) toast('全自动连写被中断；已写章节保留，可再次开始', 'warn');
          else if (aw.lastError) toast(`全自动连写结束：${aw.lastError.message || aw.lastError.code || ''}`, 'warn');
          else if (sr === 'limit-cancel') toast(`已达到本次连写 ${autoLimitLabel(aw.result?.limit ?? aw.limit ?? 'all')} 并停止，已写章节保留`, 'info');
          else if (sr === 'after-chapter-cancel') toast('本章已写完并停止连写，已写章节保留', 'info');
          else if (sr === 'user-cancel') toast('已取消连写：已写章节保留，可再次开始', 'info');
          else toast('全自动连写已完成，已刷新章节', 'success');
        } else {
          const cqNow = await reloadConsistencyQueue(false);
          await reloadChapters();
          renderLeft(); renderRight();
          if (queueActive(cqNow)) startConsistencyPolling();
          // 当前章/暂停/取消状态变化或正在看章节时才重绘中间区（避免每 1.3s 重绘聊天区打断输入焦点）
          if (st.chapterView) await refreshOpenChapter();
          else if (prevKey !== nextKey) renderCenter();
          else { const el = container.querySelector('[data-auto-fill]'); if (el) setProgressWidth(el, Number(st.autoTask?.progress) || 0); }
        }
      } catch { /* 瞬时失败下次轮询继续 */ }
    }, 1300);
  }

  async function startAutoWrite() {
    if (st.autoBusy) return;
    const pendingCount = autoPendingCount();
    if (pendingCount <= 0) { toast('没有待写章节', 'info'); return; }
    let limit = 'all';
    if (st.autoLimitMode === 'current') limit = 1;
    else if (st.autoLimitMode === 'custom') {
      const n = Number.parseInt(String(st.autoCustomN), 10);
      if (!Number.isInteger(n) || n < 1) { toast('自定义章数必须是大于 0 的整数', 'error'); return; }
      writeAutoCustomN(n);
      limit = Math.min(n, pendingCount);
    }
    const after = st.autoAfter === 'cancel' ? 'cancel' : 'pause';
    st.autoBusy = true; renderCenter();
    try {
      const r = await api.post(`${base}/auto-write`, { limit, after });
      st.autoWrite = { ...r.state, active: true, taskId: r.taskId }; st.autoTask = r.task || { id: r.taskId, status: r.status, progress: 0 };
      st.autoBusy = false;
      toast(`已开始全自动连写（${limit === 'all' ? '全部剩余' : `本次 ${limit} 章`}，写完后${after === 'cancel' ? '取消' : '暂停'}）`, 'success');
      startAutoPolling();
      void reloadConsistencyQueue(false).then((q) => { if (queueActive(q)) startConsistencyPolling(); });
      // 用任务订阅补足进度事件
      let un = null;
      un = api.subscribeTask(r.taskId, {
        onTask(t) { if (!isActive()) return; st.autoTask = t; const c = container.querySelector('#studioCenter'); if (c && !st.chapterView) renderCenter(); },
        onDone() { try { un?.(); } catch { /* ignore */ } unsubs.delete(un); if (isActive()) startAutoPolling(); },
        onError() { try { un?.(); } catch { /* ignore */ } unsubs.delete(un); },
      });
      unsubs.add(un);
      renderCenter();
    } catch (e) { st.autoBusy = false; renderCenter(); toast(errorText(e), 'error'); }
  }

  async function autoAction(kind) {
    if (st.autoBusy) return;
    st.autoBusy = true; renderCenter();
    try {
      const data = await api.post(`${base}/auto-write/${kind}`, {});
      if (data && typeof data === 'object') { const { paused, cancelling, ...rest } = data; st.autoWrite = { ...(st.autoWrite || {}), ...rest }; if (typeof paused === 'boolean') st.autoWrite.paused = paused; if (kind === 'cancel') st.autoWrite.cancelling = true; }
      toast(kind === 'pause' ? '已请求暂停（当前章完成后生效）' : kind === 'resume' ? '已继续全自动连写（若刚达到本批上限，将开启新一批）' : '已请求立即取消连写（会中断当前生成）', 'info');
      if (kind !== 'cancel') startAutoPolling();
    } catch (e) { toast(errorText(e), 'error'); }
    st.autoBusy = false; renderCenter();
  }

  async function stopAfterChapter(action) {
    if (st.autoBusy) return;
    st.autoBusy = true; renderCenter();
    try {
      const data = await api.post(`${base}/auto-write/stop-after-chapter`, { action: action || null });
      if (data && typeof data === 'object') st.autoWrite = { ...(st.autoWrite || {}), ...data };
      toast(action === 'pause' ? '已设置：写完本章后暂停（可撤销）' : action === 'cancel' ? '已设置：写完本章后取消（可撤销）' : '已撤销「本章写完后」指令', 'info');
    } catch (e) { toast(errorText(e), 'error'); }
    st.autoBusy = false; renderCenter();
  }

  // ------------------------------------------------------------------ 章节：打开 / 刷新 / 编辑
  async function refreshOpenChapter() {
    const cv = st.chapterView; if (!cv) return;
    try {
      const data = await api.get(`${base}/chapters/${encodeURIComponent(cv.chapterId)}`);
      if (!isActive()) return;
      if (st.chapterView?.chapterId !== cv.chapterId) return;
      const ch = data.chapter;
      const prevMode = cv.mode; const prevDirty = cv.dirty;
      st.chapterView = { ...cv, chapter: ch, check: prevMode === 'edit' ? cv.check : (ch.consistency || null), mode: prevMode, dirty: prevMode === 'edit' ? prevDirty : false };
      renderCenter();
    } catch { /* 保留当前视图 */ }
  }

  async function openChapter(chapterId, mode = 'read') {
    if (!chapterId) return;
    st.selectedChapterId = chapterId;
    st.exportOpen = false;
    if (st.drawer) st.drawer = null; // v0.5.0：点击章节后自动收起抽屉，打开阅读/写作
    st.chapterView = { chapterId, chapter: null, mode, blocks: [], dirty: false, activeBlock: -1, generating: null, checking: false, saving: false, check: null, error: '' };
    renderLeft(); renderCenter();
    try {
      const data = await api.get(`${base}/chapters/${encodeURIComponent(chapterId)}`);
      if (!isActive() || st.chapterView?.chapterId !== chapterId) return;
      const ch = data.chapter;
      st.chapterView.chapter = ch; st.chapterView.check = ch.consistency || null;
      if (!chapterById(chapterId)) { await reloadChapters(); renderLeft(); }
      else { const idx = st.chapters.findIndex((c) => c.id === chapterId); if (idx >= 0) st.chapters[idx] = { ...st.chapters[idx], ...ch }; }
      if (mode === 'edit') enterEditState();
      renderCenter();
      refreshChapterCliches(chapterId);
    } catch (err) {
      if (!isActive()) return;
      const cv = st.chapterView;
      st.chapterView = { ...(cv || { chapterId, mode }), chapter: null, error: errorText(err) };
      renderLeft(); renderCenter();
      const el = container.querySelector('#studioCenter'); if (el) el.innerHTML = `<div class="studio-center-inner">${emptyState('info', '章节读取失败', errorText(err), `<div class="row wrap justify-center"><button type="button" class="btn primary" data-studio-action="retry-open-chapter" data-id="${esc(chapterId)}">${icon('refresh')} 重试</button><button type="button" class="btn ghost" data-studio-action="back-to-chat">返回对话</button></div>`)}</div>`;
    }
  }

  function enterEditState() {
    const cv = st.chapterView; if (!cv) return;
    const blocks = parseBlocks(cv.chapter?.content || '');
    cv.blocks = blocks.length ? blocks : [{ type: 'text', text: '' }];
    cv.mode = 'edit'; cv.dirty = false; cv.activeBlock = -1; cv.error = '';
  }

  function markDirty() {
    const cv = st.chapterView; if (!cv) return;
    if (!cv.dirty) { cv.dirty = true; const hdr = container.querySelector('#studioCenter .ce-dirty'); if (!hdr) { const tags = container.querySelector('#studioCenter .chapter-head .row'); if (tags) { const s = document.createElement('span'); s.className = 'tag warn ce-dirty'; s.textContent = '未保存'; tags.appendChild(s); } } }
    const btn = container.querySelector('#studioCenter [data-studio-action="save-chapter"]'); if (btn) btn.disabled = false;
  }

  function getBlocksForEdit() {
    const cv = st.chapterView; if (!cv.blocks || cv.blocks.length === 0) cv.blocks = [{ type: 'text', text: '' }];
    return cv.blocks;
  }

  function insertImageBlock(img) {
    const cv = st.chapterView; if (!cv || cv.mode !== 'edit') return;
    if (!imageById(img.id)) st.images.unshift(img);
    const blocks = getBlocksForEdit();
    const anchor = Number.isInteger(cv.activeBlock) && cv.activeBlock >= 0 && cv.activeBlock < blocks.length ? cv.activeBlock : blocks.length - 1;
    blocks.splice(anchor + 1, 0, { type: 'image', scheme: 'img', id: img.id, caption: img.caption || '', width: 'medium' });
    cv.activeBlock = -1; cv.dirty = true; cv.error = '';
    renderCenter();
    toast('图片已插入' + (anchor >= 0 ? '所选段落之后' : '章末') + '；可修改图注与宽度，保存后生效', 'success');
  }

  async function saveChapter() {
    const cv = st.chapterView; if (!cv || cv.saving) return;
    cv.saving = true; cv.error = ''; renderCenter();
    try {
      const content = serializeBlocks(getBlocksForEdit());
      if (!content.trim()) { cv.saving = false; cv.error = '正文不能为空（可以只插入图片，但至少需要一个段落或一张图）'; renderCenter(); toast(cv.error, 'warn'); return; }
      const data = await api.put(`${base}/chapters/${encodeURIComponent(cv.chapterId)}`, { content });
      if (!isActive()) return;
      const ch = data.chapter; const version = data.version;
      const idx = st.chapters.findIndex((c) => c.id === cv.chapterId); if (idx >= 0) st.chapters[idx] = { ...st.chapters[idx], ...ch };
      st.chapterView = { ...cv, chapter: ch, mode: 'read', blocks: [], dirty: false, saving: false, check: null, error: '', versionsDirty: true };
      renderLeft(); renderCenter();
      toast(version ? `已保存并生成新版本（${fmtNum(version.wordCount)} 字，插图不计字数）` : '已保存（内容没有变化，未生成新版本）', 'success');
      refreshChapterCliches(cv.chapterId);
    } catch (e) {
      if (!isActive()) return;
      cv.saving = false; cv.error = errorText(e); renderCenter(); toast(cv.error, 'error');
    }
  }

  function openActionPrompt(action) {
    const label = CHAPTER_ACTION_LABEL[action] || action;
    const placeholders = { generate: '可选：本章的额外写作要求（如：节奏慢一点，多写对白）', continue: '可选：续写方向（如：雨夜反转，角色更克制；续写 600 字）', rewrite: '可选：重写要求（如：改成第一人称；让对白更克制）', expand: '可选：扩写要求（如：扩写到 800 字，增加港口雾气的细节）', polish: '可选：润色要求（如：去 AI 腔、统一冷峻基调）' };
    let el = null; let text = '';
    const html = () => `<div class="modal-head"><div><h2 class="modal-title">${esc(label)}</h2><p class="modal-sub">${action === 'generate' ? 'AI 会按本章大纲与前情生成整章正文并保存为新版本。' : `AI 会对当前章节执行「${esc(label)}」并保存为新版本；你可以在下方补充要求（可留空）。`}</p></div><button type="button" class="icon-btn" data-ce-prompt="cancel" aria-label="关闭">${icon('x')}</button></div>
      <div class="modal-body"><div class="field"><label class="f-label" for="cePromptInput">额外要求 <span class="opt">可选 · ≤2000 字</span></label><textarea id="cePromptInput" class="input" rows="3" maxlength="2000" placeholder="${esc(placeholders[action] || '')}">${esc(text)}</textarea></div><div class="field-note">模型输出质量依赖上游；生成结果会保留为版本，可随时在版本历史中恢复旧版。</div></div>
      <div class="modal-foot"><button type="button" class="btn ghost" data-ce-prompt="cancel">取消</button><button type="button" class="btn primary" data-ce-prompt="ok">${icon('sparkles')} 开始${esc(label)}</button></div>`;
    openModal({
      className: 'modal-md modal-ce-prompt', ariaLabel: `${label}要求`, html: html(),
      onMount(node) {
        el = node;
        node.addEventListener('input', (ev) => { if (ev.target.id === 'cePromptInput') text = ev.target.value; });
        node.addEventListener('click', (ev) => {
          const b = ev.target.closest('[data-ce-prompt]'); if (!b) return;
          if (b.dataset.cePrompt === 'cancel') { closeModal(); return; }
          closeModal({ action, instructions: (el?.querySelector('#cePromptInput')?.value || text || '').trim() });
        });
      },
      onClose(res) {
        if (res && res.action === action) chapterGenerate(action, res.instructions || '').catch((e) => toast(errorText(e), 'error'));
      },
    });
  }

  async function chapterGenerate(action, instructions = '') {
    const cv = st.chapterView; if (!cv || cv.generating) return;
    cv.generating = action; cv.error = ''; renderCenter();
    try {
      const data = await api.post(`${base}/chapters/${encodeURIComponent(cv.chapterId)}/generate`, { action, ...(instructions ? { instructions } : {}) });
      if (!isActive()) return;
      const ch = { ...data.chapter, ...(data.styleFit ? { styleFit: data.styleFit } : {}) };
      if (st.chapterView?.chapterId === cv.chapterId) {
        st.chapterView = { ...st.chapterView, chapter: ch, mode: 'read', blocks: [], dirty: false, generating: null, check: null, error: '', activeBlock: -1 };
      }
      const idx = st.chapters.findIndex((c) => c.id === cv.chapterId); if (idx >= 0) st.chapters[idx] = { ...st.chapters[idx], ...ch };
      renderLeft(); renderCenter();
      const warns = asArray(data.warnings);
      toast(`已${CHAPTER_ACTION_LABEL[data.action] || data.action || action}并保存为新版本（${fmtNum(Number(ch.wordCount) || 0)} 字）`, 'success');
      if (data.styleFit) toast(`文风贴合度：${data.styleFit.score} 分${data.styleFit.llmError ? '（LLM 评审不可用，仅本地指标）' : ''}`, 'info');
      else if (data.styleFitError) toast(`文风贴合度评估失败（不影响正文）：${data.styleFitError.message || data.styleFitError.code}`, 'info');
      if (warns.length) toast(`模型提示：${warns[0]}`, 'info');
      refreshChapterCliches(cv.chapterId);
    } catch (e) {
      if (!isActive()) return;
      cv.generating = null; cv.error = errorText(e); renderCenter(); toast(cv.error, 'error');
    }
  }

  async function runConsistencyCheck() {
    const cv = st.chapterView; if (!cv || cv.checking) return;
    cv.checking = true; cv.error = ''; renderCenter();
    try {
      const data = await api.post(`${base}/chapters/${encodeURIComponent(cv.chapterId)}/check`, {});
      if (!isActive()) return;
      cv.checking = false; cv.check = data;
      const idx = st.chapters.findIndex((c) => c.id === cv.chapterId); if (idx >= 0) st.chapters[idx] = { ...st.chapters[idx], consistency: data };
      renderCenter();
      toast(data.ok ? '一致性自检通过：未发现需处理的问题' : `一致性自检完成：发现需处理问题`, data.ok ? 'success' : 'warn');
    } catch (e) { if (!isActive()) return; cv.checking = false; cv.error = errorText(e); renderCenter(); toast(cv.error, 'error'); }
  }

  async function fixByConsistency() {
    const cv = st.chapterView; const c = cv?.check; if (!cv || !c || cv.generating) return;
    const issues = asArray(c.issues);
    let msg = '请根据一致性自检的建议修订本章，保持其余情节不变：' + issues.slice(0, 6).map((it, i) => `${i + 1}) ${it.severity || ''} ${it.typeLabel || it.category || ''}：${it.description || it.conflict || ''} 建议：${it.suggestion || ''}`).join('；');
    if (msg.length > 2000) msg = `${msg.slice(0, 1990)}…`;
    cv.generating = 'fix'; cv.error = ''; renderCenter();
    try {
      const data = await api.post(`${base}/chat`, { message: msg, action: 'custom', chapterId: cv.chapterId });
      if (!isActive()) return;
      if (data?.messages?.user) st.messages.push(data.messages.user);
      if (data?.messages?.assistant) st.messages.push(data.messages.assistant);
      await reloadChapters();
      const idx = st.chapters.findIndex((x) => x.id === cv.chapterId);
      const ch = idx >= 0 ? st.chapters[idx] : null;
      let full = ch;
      if (ch) { const fresh = await api.get(`${base}/chapters/${encodeURIComponent(cv.chapterId)}`).catch(() => null); if (fresh?.chapter) full = fresh.chapter; }
      if (st.chapterView?.chapterId === cv.chapterId) st.chapterView = { ...st.chapterView, chapter: full || cv.chapter, generating: null, check: (full?.consistency) || null, error: '' };
      renderLeft(); renderCenter(); renderRight();
      toast('已按自检建议修订并保存为新版本（可在版本历史对比）', 'success');
    } catch (e) { if (!isActive()) return; cv.generating = null; cv.error = errorText(e); renderCenter(); toast(cv.error, 'error'); }
  }

  // ---- 章节版本历史（并排对比 + 恢复）
  async function openVersionsModal() {
    const cv = st.chapterView; if (!cv) return;
    let el = null; let items = []; let currentId = cv.chapter.currentVersionId || null; let selectedId = null; let selected = null; let loading = true; let loadErr = ''; let busy = false; let err = '';
    const chapterTitle = cv.chapter.title || '';
    const renderContent = (content) => (content && content.trim() ? `<div class="ver-content">${renderProjectContentHtml(content, { esc, imgUrl: (scheme, id) => (scheme === 'img' && imageById(id) ? api.mediaUrl(imageById(id).url) : '') })}</div>` : '<div class="tiny muted">（空白）</div>');
    const html = () => {
      if (loading) return '<div class="modal-loading"><span class="spinner"></span> 正在读取版本历史…</div>';
      if (loadErr) return `<div class="modal-head"><div><h2 class="modal-title">版本历史</h2></div><button type="button" class="icon-btn" data-ver-action="close" aria-label="关闭">${icon('x')}</button></div><div class="modal-body"><div class="import-error" role="alert">${icon('info')}<div>${esc(loadErr)}</div></div><div class="row wrap justify-center"><button type="button" class="btn secondary" data-ver-action="reload">${icon('refresh')} 重试</button></div></div>`;
      const fresh = items.slice().reverse();
      return `<div class="modal-head"><div><h2 class="modal-title">版本历史 · ${esc(chapterTitle)}</h2><p class="modal-sub">每次生成、改写、手动保存与恢复都会存为版本（每章保留最近 200 版）。选择左侧任一版本，与当前版本并排对比；恢复不会删除任何历史。</p></div><button type="button" class="icon-btn" data-ver-action="close" aria-label="关闭" ${busy ? 'disabled' : ''}>${icon('x')}</button></div>
        <div class="modal-body ver-modal-body">
          ${err ? `<div class="import-error" role="alert">${icon('info')}<div>${esc(err)}</div></div>` : ''}
          <div class="ver-layout">
            <div class="ver-list" role="listbox" aria-label="版本列表">${fresh.length === 0 ? '<div class="tiny muted">本章还没有版本（保存或生成正文后会生成版本）。</div>' : fresh.map((v) => `<button type="button" class="ver-item ${selectedId === v.versionId ? 'active' : ''}" data-ver-action="select" data-id="${esc(v.versionId)}" ${busy ? 'disabled' : ''}>
                <span class="ver-top"><b>${esc(ACTION_LABEL[v.action] || v.action || '版本')}</b>${v.isCurrent ? '<span class="tag ok">当前</span>' : ''}${selectedId === v.versionId ? '<span class="tag accent">对比中</span>' : ''}</span>
                <span class="tiny muted">${esc(fmtDateTime(v.createdAt))} · ${fmtNum(v.wordCount || 0)} 字${v.imageCount ? ` · ${v.imageCount} 图` : ''}</span>
                <span class="ver-preview">${esc(v.preview || '')}</span>
              </button>`).join('')}</div>
            <div class="ver-detail">${selected
        ? `<div class="ver-detail-head"><div><b>${esc(ACTION_LABEL[selected.action] || selected.action || '版本')}</b> <span class="tiny muted">${esc(fmtDateTime(selected.createdAt))} · ${fmtNum(selected.wordCount || 0)} 字${selected.instructions ? ` · ${esc(selected.instructions)}` : ''}</span></div><button type="button" class="btn primary sm" data-ver-action="restore" ${busy || selected.isCurrent ? 'disabled' : ''} title="${selected.isCurrent ? '这就是当前版本' : '恢复为当前版本（新建一个版本，不删除历史）'}">${busy ? '<span class="spinner sm"></span>' : icon('refresh')} ${selected.isCurrent ? '当前版本' : '恢复此版本'}</button></div>
            <div class="ver-compare"><div class="ver-col"><div class="ver-col-title">当前版本</div>${renderContent(cv.chapter.content || '')}</div><div class="ver-col"><div class="ver-col-title">所选版本</div>${renderContent(selected.content || '')}</div></div>`
        : `<div class="ver-empty">${icon('clock')}<p>从左侧选择一个版本，查看内容并与当前版本并排对比。</p></div>`}</div>
          </div>
        </div>
        <div class="modal-foot"><button type="button" class="btn ghost" data-ver-action="close" ${busy ? 'disabled' : ''}>关闭</button></div>`;
    };
    const paint = () => { if (el) el.innerHTML = html(); };
    const load = async () => {
      loading = true; loadErr = '';
      try { const data = await api.get(`${base}/chapters/${encodeURIComponent(cv.chapterId)}/versions`); items = asArray(data?.items); currentId = data?.currentVersionId || currentId; } catch (e) { loadErr = errorText(e); }
      loading = false; paint();
    };
    openModal({
      className: 'modal-wide modal-versions', ariaLabel: '版本历史', html: '<div class="modal-loading"><span class="spinner"></span> 正在读取版本历史…</div>',
      onMount(node) {
        el = node;
        node.addEventListener('click', async (ev) => {
          const b = ev.target.closest('[data-ver-action]'); if (!b || b.disabled) return;
          const action = b.dataset.verAction;
          if (action === 'close') { if (!busy) closeModal(); return; }
          if (action === 'reload') { load(); return; }
          if (action === 'select') {
            selectedId = b.dataset.id; busy = true; err = ''; paint();
            try { const data = await api.get(`${base}/chapters/${encodeURIComponent(cv.chapterId)}/versions/${encodeURIComponent(selectedId)}`); selected = data.version; } catch (e) { err = errorText(e); selected = null; }
            busy = false; paint(); return;
          }
          if (action === 'restore') {
            if (!selected || selected.isCurrent) return;
            busy = true; err = ''; paint();
            try {
              const data = await api.post(`${base}/chapters/${encodeURIComponent(cv.chapterId)}/versions/${encodeURIComponent(selected.versionId)}/restore`, {});
              busy = false; closeModal();
              if (!isActive()) return;
              const idx = st.chapters.findIndex((c) => c.id === cv.chapterId); if (idx >= 0) st.chapters[idx] = { ...st.chapters[idx], ...data.chapter };
              if (st.chapterView?.chapterId === cv.chapterId) st.chapterView = { ...st.chapterView, chapter: data.chapter, mode: 'read', blocks: [], dirty: false, check: null, error: '' };
              renderLeft(); renderCenter();
              toast(`已恢复为所选版本的内容并生成新版本（旧历史保留）`, 'success');
              refreshChapterCliches(cv.chapterId);
            } catch (e) { busy = false; err = errorText(e); paint(); toast(err, 'error'); }
          }
        });
      },
      onClose() { el = null; },
    });
    load();
  }

  // ------------------------------------------------------------------ 导出 / 删除 / 设置保存
  async function exportBook(format) {
    st.exportOpen = false; renderTop();
    const fallback = { txt: '全书.txt', md: '全书.md', mdzip: '全书-Markdown.zip', epub: '全书.epub' }[format] || 'export.bin';
    try {
      const url = `${base}/export?format=${encodeURIComponent(format)}`;
      toast(`正在生成导出文件…`, 'info');
      const r = await downloadWithAuth(url, { fallbackName: fallback });
      if (!r?.desktop) toast(`已开始下载：${r.filename}`, 'success');
    } catch (e) { toast(errorText(e), 'error'); }
  }

  async function exportChapter() {
    const cv = st.chapterView; if (!cv) return;
    try {
      toast('正在生成单章 TXT…', 'info');
      const r = await downloadWithAuth(`${base}/chapters/${encodeURIComponent(cv.chapterId)}/export?format=txt`, { fallbackName: 'chapter.txt' });
      if (!r?.desktop) toast(`已开始下载：${r.filename}`, 'success');
    } catch (e) { toast(errorText(e), 'error'); }
  }

  async function deleteProject() {
    // v0.3.1：与作品卡/侧栏共用同一确认文案、409 提示与删除流程（deleteFlow.js）。
    const result = await deleteProjectFlow(st.project);
    if (result?.deleted) {
      stopAutoPolling();
      navigate('/works');
    }
  }

  async function onSetMode(value) {
    if (st.project.writingMode === value) return;
    try {
      if (value === 'fanfic' && !st.project.fanficSourceBookId) {
        const books = await store.loadBooks(true).catch(() => []);
        if (!books.length) { toast('同人续写·改写需要先到参考书库导入来源原书', 'warn'); return; }
        openSourceBookPicker(books, async (bookId) => {
          try {
            const data = await api.patch(base, { writingMode: 'fanfic', fanficSourceBookId: bookId });
            st.project = data.project; renderTop(); renderCenter(); renderRight();
            toast('已切换为「同人续写·改写」并指定来源原书：后续生成会参考原书人物、设定、前情与文风', 'success');
          } catch (e) { toast(errorText(e), 'error'); }
        });
        return;
      }
      const data = await api.patch(base, { writingMode: value });
      st.project = data.project; renderTop(); renderCenter(); renderRight();
      toast(value === 'fanfic' ? '已切换为「同人续写·改写」：后续写作会沿用来源原书的人物/设定/文风；已有大纲与正文不会自动改动' : '已切换为「原创参照」：后续写作会写全新的故事，不再沿用原书人物与世界观；已有大纲与正文不会自动改动', 'success');
    } catch (e) { toast(errorText(e), 'error'); }
  }

  function openSourceBookPicker(books, onChoose) {
    openModal({
      className: 'modal-md modal-sourcebook', ariaLabel: '选择同人来源原书',
      html: `<div class="modal-head"><div><h2 class="modal-title">选择同人来源原书</h2><p class="modal-sub">同人续写·改写必须指定来源原书；原书正文片段与口味档案会在写作时作为素材。请确保你有相应授权。</p></div><button type="button" class="icon-btn" data-sb-close aria-label="关闭">${icon('x')}</button></div>
        <div class="modal-body"><div class="sb-list">${books.map((b) => `<button type="button" class="sb-item" data-sb-pick data-id="${esc(b.id)}"><b>《${esc(b.title)}》</b><span class="tiny muted">${esc(b.author || '佚名')} · ${fmtNum(b.chapterCount || 0)} 章${b.sample ? ' · 示例' : ''}</span></button>`).join('')}</div></div>
        <div class="modal-foot"><button type="button" class="btn ghost" data-sb-close>取消</button></div>`,
      onMount(el) {
        el.addEventListener('click', (ev) => {
          const pick = ev.target.closest('[data-sb-pick]'); if (pick) { const id = pick.dataset.id; closeModal(); onChoose(id); return; }
          if (ev.target.closest('[data-sb-close]')) closeModal();
        });
      },
    });
  }

  async function onSetPacing(value) {
    if (st.project.pacing === value) return;
    try {
      const data = await api.patch(base, { pacing: value });
      st.project = data.project; renderTop(); renderCenter(); renderRight();
      toast(value === 'auto' ? '已切换为「全自动连写」：确认大纲后可一键连续写作，自动维护故事圣经与一致性自检；已有正文不会改动' : '已切换为「人机协作」：确认大纲后由你在对话里逐章指挥写作；已有正文不会改动', 'success');
    } catch (e) { toast(errorText(e), 'error'); }
  }

  // ------------------------------------------------------------------ 事件委托
  const onClick = async (ev) => {
    const filterBtn = ev.target.closest('[data-chapter-filter]');
    if (filterBtn) { st.chapterFilter = filterBtn.dataset.chapterFilter || 'all'; renderLeft(); return; }
    const exportBtn = ev.target.closest('[data-export]');
    if (exportBtn) { await exportBook(exportBtn.dataset.export); return; }
    if (st.exportOpen && !ev.target.closest('.export-wrap')) { st.exportOpen = false; renderTop(); }
    const ceActionBtn = ev.target.closest('[data-ce-action]');
    if (ceActionBtn) {
      const cv = st.chapterView; if (!cv) return;
      const action = ceActionBtn.dataset.ceAction; const index = Number(ceActionBtn.dataset.index);
      if (action === 'move-up' || action === 'move-down') return; // 图片上/下移走 data-studio-action
      if (action === 'delete-image') {
        const b = cv.blocks[index]; if (!b) return;
        cv.blocks.splice(index, 1); if (cv.blocks.length === 0) cv.blocks.push({ type: 'text', text: '' });
        cv.activeBlock = -1; cv.dirty = true; renderCenter(); return;
      }
      return;
    }
    const btn = ev.target.closest('[data-studio-action]'); if (!btn || btn.disabled) return;
    const action = btn.dataset.studioAction;
    if (action === 'reload-page') { loadInitial(); return; }
    if (action === 'retry-open-chapter') { openChapter(btn.dataset.id || st.chapterView?.chapterId, 'read'); return; }
    if (action === 'toggle-export') { st.exportOpen = !st.exportOpen; renderTop(); return; }
    if (action === 'delete-project') { await deleteProject(); return; }
    if (action === 'set-mode') { await onSetMode(btn.dataset.value); return; }
    if (action === 'set-pacing') { await onSetPacing(btn.dataset.value); return; }
    if (action === 'drawer') { setDrawer(btn.dataset.drawer); return; }
    if (action === 'drawer-close') { setDrawer(null); return; }
    if (action === 'open-chapter') { await openChapter(btn.dataset.id, 'read'); return; }
    if (action === 'back-to-chat') { st.chapterView = null; st.exportOpen = false; renderLeft(); renderCenter({ scrollTop: true }); return; }
    if (action === 'generate-outline') { await generateOutline(); return; }
    if (action === 'confirm-outline') { await confirmOutline(); return; }
    if (action === 'outline-edit') { openOutlineEditor(); return; }
    if (action === 'auto-limit') { st.autoLimitMode = ['all', 'current', 'custom'].includes(btn.dataset.value) ? btn.dataset.value : 'all'; renderCenter(); return; }
    if (action === 'auto-after') { st.autoAfter = btn.dataset.value === 'cancel' ? 'cancel' : 'pause'; renderCenter(); return; }
    if (action === 'auto-stop-after') { await stopAfterChapter(btn.dataset.action || null); return; }
    if (action === 'auto-start') { await startAutoWrite(); return; }
    if (action === 'auto-pause') { await autoAction('pause'); return; }
    if (action === 'auto-resume') { await autoAction('resume'); return; }
    if (action === 'auto-cancel') { await autoAction('cancel'); return; }
    if (action === 'send-chat') { await sendChat(st.chatDraft); return; }
    if (action === 'toggle-chat-override') { st.chatOverride.open = !st.chatOverride.open; if (st.chatOverride.open) st.chatQuickOpen = false; renderCenter(); const ms = container.querySelector('#chatMessages'); if (ms) ms.scrollTop = ms.scrollHeight; return; }
    if (action === 'reset-chat-override') { resetChatOverrideState(true); renderCenter(); const ms = container.querySelector('#chatMessages'); if (ms) ms.scrollTop = ms.scrollHeight; return; }
    if (action === 'retry-chat') { if (st.lastFailedMessage) { st.chatError = ''; await sendChat(st.lastFailedMessage); } return; }
    if (action === 'toggle-quick-menu') {
      if (st.chatBusy || !st.outline) return;
      st.chatQuickOpen = !st.chatQuickOpen;
      if (st.chatQuickOpen) st.chatOverride.open = false;
      renderCenter();
      const focusEl = container.querySelector(st.chatQuickOpen ? '#chatQuickMenu .chip-btn' : '.chat-quick-toggle');
      if (focusEl) focusEl.focus();
      return;
    }
    if (action === 'quick-chip') { st.chatQuickOpen = false; await sendChat(btn.dataset.message); return; }
    if (action === 'extract-characters') { await extractCharacters(); return; }
    if (action === 'open-character') { openCharacterModal(btn.dataset.id); return; }
    if (action === 'chapter-edit') { enterEditState(); renderCenter(); setTimeout(() => { const first = container.querySelector('.ce-text'); if (first) { first.focus(); } }, 30); return; }
    if (action === 'cancel-edit') {
      const cv = st.chapterView; if (!cv) return;
      if (cv.dirty) { const ok = await confirmDialog({ title: '放弃未保存的修改？', text: '当前编辑内容尚未保存，放弃后恢复为上次保存的正文。', confirmText: '放弃修改', danger: true }); if (!ok) return; }
      st.chapterView = { ...cv, mode: 'read', blocks: [], dirty: false, error: '', activeBlock: -1 }; renderCenter(); return;
    }
    if (action === 'save-chapter') { await saveChapter(); return; }
    if (action === 'chapter-insert-image') {
      const cv = st.chapterView; if (!cv || cv.mode !== 'edit') return;
      openImagePicker({ projectId: pid, title: '插入图片到章节', onPick: (img) => { if (img) insertImageBlock(img); } });
      return;
    }
    if (action === 'ce-move-image') {
      const cv = st.chapterView; if (!cv) return; const i = Number(btn.dataset.index); const dir = Number(btn.dataset.dir); const j = i + dir;
      if (!cv.blocks || i < 0 || j < 0 || j >= cv.blocks.length) return;
      const [it] = cv.blocks.splice(i, 1); cv.blocks.splice(j, 0, it); cv.activeBlock = -1; cv.dirty = true; renderCenter(); return;
    }
    if (action === 'ce-delete-image') {
      const cv = st.chapterView; if (!cv) return; const i = Number(btn.dataset.index);
      if (!cv.blocks || !cv.blocks[i]) return; cv.blocks.splice(i, 1); if (cv.blocks.length === 0) cv.blocks.push({ type: 'text', text: '' }); cv.activeBlock = -1; cv.dirty = true; renderCenter(); return;
    }
    if (action === 'chapter-versions') { await openVersionsModal(); return; }
    if (action === 'chapter-check') { await runConsistencyCheck(); return; }
    if (action === 'chapter-style-fit') { await runStyleFit(); return; }
    if (action === 'consistency-fix') { await fixByConsistency(); return; }
    if (action === 'chapter-generate') { openActionPrompt(btn.dataset.value); return; }
    if (action === 'export-chapter') { await exportChapter(); return; }
    if (action === 'save-bible') { await saveBible(); return; }
    if (action === 'bible-full-update') { await startBibleFullUpdate(); return; }
    if (action === 'update-bible') { await updateBibleFromChapter(); return; }
    if (action === 'bible-add-char') { mutateBibleDraft((d) => { d.characters = asArray(d.characters); d.characters.push({ name: '', role: '', identity: '', short: '', detailed: '', currentState: '', traits: [], appearIn: [] }); }); return; }
    if (action === 'bible-del-char') { mutateBibleDraft((d) => { d.characters = asArray(d.characters); d.characters.splice(Number(btn.dataset.index), 1); }); return; }
    if (action === 'bible-add-timeline') { mutateBibleDraft((d) => { d.timeline = asArray(d.timeline); d.timeline.push({ time: '', event: '', chapter: '' }); }); return; }
    if (action === 'bible-del-timeline') { mutateBibleDraft((d) => { d.timeline = asArray(d.timeline); d.timeline.splice(Number(btn.dataset.index), 1); }); return; }
    if (action === 'bible-add-foreshadow') { mutateBibleDraft((d) => { d.foreshadowing = asArray(d.foreshadowing); d.foreshadowing.push({ content: '', setupChapter: '', revealChapter: '', status: 'planned' }); }); return; }
    if (action === 'bible-del-foreshadow') { mutateBibleDraft((d) => { d.foreshadowing = asArray(d.foreshadowing); d.foreshadowing.splice(Number(btn.dataset.index), 1); }); return; }
  };

  const onInput = (ev) => {
    const t = ev.target;
    if (t.id === 'chatInput') { st.chatDraft = t.value; return; }
    if (t.id === 'autoCustomN') {
      const raw = String(t.value || '').replace(/[^\d]/g, '').slice(0, 6);
      const n = Number.parseInt(raw, 10);
      st.autoCustomN = Number.isInteger(n) && n >= 1 ? n : 5;
      writeAutoCustomN(st.autoCustomN);
      const label = container.querySelector('[data-auto-start-label]');
      if (label) label.textContent = autoStartLabel();
      return;
    }
    if (t.id === 'chatOverrideThink') {
      const level = THINK_LEVELS[Number(t.value)] || 'auto';
      st.chatOverride.thinking = level;
      const ctl = t.closest('.think-ctl');
      if (ctl) {
        ctl.classList.toggle('is-auto', level === 'auto');
        const out = ctl.querySelector('#chatOverrideThinkVal'); if (out) out.textContent = THINK_LABELS[level];
        t.setAttribute('aria-valuetext', THINK_LABELS[level]);
      }
      return;
    }
    if (t.id === 'outlineInstructions') { st.outlineInstrDraft = t.value; return; }
    if (t.id === 'charPrompt') return;
    if (t.dataset.ceBlock !== undefined) {
      const cv = st.chapterView; if (!cv) return; const i = Number(t.dataset.ceBlock); if (!cv.blocks?.[i]) return;
      cv.blocks[i].text = t.value; cv.activeBlock = i;
      t.style.height = 'auto'; t.style.height = `${Math.max(64, t.scrollHeight + 2)}px`;
      markDirty(); return;
    }
    if (t.dataset.ceCaption !== undefined) {
      const cv = st.chapterView; if (!cv) return; const i = Number(t.dataset.ceCaption); if (cv.blocks?.[i]) { cv.blocks[i].caption = t.value; markDirty(); } return;
    }
    if (t.dataset.bibleKind !== undefined) {
      const d = st.bibleDraft; if (!d) return;
      // data-bible-kind="character" 对应 draft.characters（复数），timeline / foreshadowing 同名
      const key = t.dataset.bibleKind === 'character' ? 'characters' : t.dataset.bibleKind;
      const list = asArray(d[key]); const item = list[Number(t.dataset.index)]; if (!item) return;
      if (t.dataset.field === 'speechExamples') { item.speechExamples = String(t.value || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean).slice(0, 3); return; }
      item[t.dataset.field] = t.value; return;
    }
    if (t.dataset.bibleWorld !== undefined) {
      const d = st.bibleDraft; if (!d) return; d.world = d.world || {}; if (t.dataset.bibleWorld === 'rules') d.world.rules = t.value.split(/\r?\n/).map((s) => s.trim()).filter(Boolean); else d.world[t.dataset.bibleWorld] = t.value; return;
    }
  };

  const onChange = async (ev) => {
    const t = ev.target;
    if (t.id === 'chatOverrideModel') {
      const v = parseModelVal(t.value);
      st.chatOverride.channelId = v.channelId; st.chatOverride.model = v.model;
      renderCenter();
      const ms = container.querySelector('#chatMessages'); if (ms) ms.scrollTop = ms.scrollHeight;
      return;
    }
    if (t.dataset?.ceWidth !== undefined) {
      const cv = st.chapterView; if (!cv) return; const i = Number(t.dataset.ceWidth); if (cv.blocks?.[i]) { cv.blocks[i].width = ['small', 'medium', 'large'].includes(t.value) ? t.value : 'medium'; markDirty(); const fig = t.closest('.ce-image-block'); if (fig) { fig.classList.remove('width-small', 'width-medium', 'width-large'); fig.classList.add(`width-${cv.blocks[i].width}`); } }
      return;
    }
    if (t.dataset?.bibleKind === 'foreshadowing' && t.dataset?.field === 'status') { const d = st.bibleDraft; const list = asArray(d?.['foreshadowing']); const item = list[Number(t.dataset.index)]; if (item) item.status = t.value; }
  };

  const onKeydown = (ev) => {
    if (ev.key === 'Escape' && st.drawer) { ev.preventDefault(); setDrawer(null); return; }
    if (ev.key === 'Escape' && (st.chatQuickOpen || st.chatOverride.open)) {
      ev.preventDefault();
      const wasQuick = st.chatQuickOpen;
      st.chatQuickOpen = false; st.chatOverride.open = false;
      renderCenter();
      const back = container.querySelector(wasQuick ? '.chat-quick-toggle' : '.chat-override-toggle');
      if (back) back.focus();
      return;
    }
    const t = ev.target;
    if (t.id === 'chatInput' && ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) { ev.preventDefault(); if (!st.chatBusy) sendChat(st.chatDraft); return; }
    if (t.dataset?.ceBlock !== undefined && (ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 's') { ev.preventDefault(); saveChapter(); }
  };

  const onFocusin = (ev) => {
    const t = ev.target;
    if (t.dataset?.ceBlock !== undefined) { const cv = st.chapterView; if (cv) cv.activeBlock = Number(t.dataset.ceBlock); }
  };

  container.addEventListener('click', onClick);
  container.addEventListener('input', onInput);
  container.addEventListener('change', onChange);
  container.addEventListener('keydown', onKeydown);
  container.addEventListener('focusin', onFocusin);
  ctx.onCleanup(() => {
    dead = true; stopAutoPolling(); stopConsistencyPolling();
    for (const un of unsubs) { try { un?.(); } catch { /* ignore */ } }
    unsubs.clear();
    container.removeEventListener('click', onClick);
    container.removeEventListener('input', onInput);
    container.removeEventListener('change', onChange);
    container.removeEventListener('keydown', onKeydown);
    container.removeEventListener('focusin', onFocusin);
  });

  await loadInitial();
}