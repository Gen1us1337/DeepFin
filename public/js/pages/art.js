/**
 * 画图工坊（#/art）——里程碑 5。
 * - 选作品：显示该作品人物（来自故事圣经/人物图鉴）；没有人物时可一键「提取人物」；也支持自由创作（不需人物）。
 * - 两种对象：人物画图 / 自由创作。
 * - 画风：预设 chips（二次元 + 常见风格）→ 填入画风提示词（可改写/追加，用户提示词优先级最高）；作品默认画风（设为默认/清除）。
 * - 画面情节描述：AI 生成（人物+大纲+参考章节+补充想法）或自由创作时让 AI 写得更具体；文本域可随意修改。
 * - 开始画图：由后端拼最终 prompt 调 ImageAdapter（硅基流动）；结果可放大、编辑图注/情节描述、重画、复制、下载、删除、插入章节。
 * - 图库：本项目全部图片（AI 人物图 / 自由创作 / 本地上传 / 人物形象图），筛选、详情、上传本地图、插入章节文末。
 * - 未配置模型时明确引导去设置；所有数据走真实 /api/v1 接口；纯代码渲染，无内联脚本/样式（CSP 兼容）。
 */
import * as api from '../api.js';
import * as store from '../store.js';
import { navigate } from '../router.js';
import {
  icon, esc, fmtNum, fmtDateTime, timeAgo, toast, errorText, confirmDialog, openModal, closeModal, emptyState, copyWithToast, copyText,
} from '../ui.js';
import { downloadWithAuth } from '../download.js';

const PROJECT_KEY = 'deepfin.art.project';
const FILTERS = [['all', '全部'], ['character', '人物图'], ['freeform', '自由创作'], ['upload', '本地上传']];
const ASPECTS = [['portrait', '竖图', '1024×1536'], ['square', '方图', '1024×1024'], ['landscape', '横图', '1536×1024']];

function asArray(v) { return Array.isArray(v) ? v : []; }
function charInitial(name) { return String(name || '人').trim().slice(0, 1) || '人'; }
function imageKind(img) {
  if (img.type === 'uploaded') return 'upload';
  if (img.characterId) return 'character';
  return 'freeform';
}
function kindLabel(img) {
  const k = imageKind(img);
  if (k === 'upload') return '本地上传';
  if (k === 'character') return '人物图';
  return '自由创作';
}
function safeFileBase(name, fallback = 'art.png') {
  const s = String(name || '').replace(/[\\/:*?"<>|\r\n]+/g, ' ').trim().slice(0, 40);
  return s || fallback;
}

export async function renderArt(container, ctx) {
  let dead = false;
  const isActive = () => !dead && ctx.isActive();
  let st = {
    loading: true, fatal: '', works: [], projectId: null, projectLoading: false,
    project: null, characters: [], images: [], chapters: [], presets: null, presetMap: new Map(),
    modelSettings: null, imageOverride: '',
    models: { text: true, image: true },
    mode: 'character', selectedCharId: null, hint: '', chapterIds: [], scene: '',
    chapterPickerOpen: false, chapterSearch: '',
    drawerOpen: false, // v0.5.0：生成设置右侧浮层抽屉，默认收起
    stylePresetId: null, stylePrompt: '', aspect: 'portrait',
    sceneBusy: false, genBusy: false, uploadBusy: false, extractBusy: false, defaultBusy: false,
    sceneError: '', sceneErrorCode: '', genError: '', genErrorCode: '', projectError: '',
    resultId: null, resultEdit: { caption: '', sceneDescription: '' },
    galleryFilter: 'all',
  };

  // ------------------------------------------------------------------ 数据加载
  function queryProjectId() {
    try {
      const qi = window.location.hash.indexOf('?');
      if (qi >= 0) return new URLSearchParams(window.location.hash.slice(qi + 1)).get('project');
    } catch { /* ignore */ }
    return null;
  }
  function rememberProject(pid) { try { localStorage.setItem(PROJECT_KEY, pid || ''); } catch { /* ignore */ } }

  async function loadInitial() {
    st.loading = true; st.fatal = ''; container.innerHTML = `<div class="page art-page"><div class="loading-block"><span class="spinner"></span> 正在打开画图工坊…</div></div>`;
    try {
      const [works, presets, settings] = await Promise.all([
        store.loadWorks(true),
        api.get('/art/style-presets'),
        api.get('/settings').then((r) => r.settings || {}).catch(() => null),
      ]);
      if (!isActive()) return;
      st.works = asArray(works);
      st.presets = presets;
      st.presetMap = new Map(asArray(presets?.presets).map((p) => [p.id, p]));
      if (settings) {
        st.modelSettings = settings;
        st.models = {
          text: hasConfiguredCapability(settings, 'text'),
          image: hasConfiguredCapability(settings, 'image'),
        };
      }
      let chosen = queryProjectId();
      let remembered = null; try { remembered = localStorage.getItem(PROJECT_KEY); } catch { /* ignore */ }
      if (!chosen || !st.works.some((w) => w.id === chosen)) chosen = (remembered && st.works.some((w) => w.id === remembered)) ? remembered : (st.works[0]?.id || null);
      st.loading = false;
      if (!chosen) { st.projectId = null; render(); return; }
      await selectProject(chosen, { initial: true });
    } catch (err) {
      if (!isActive()) return;
      st.loading = false; st.fatal = errorText(err); render();
    }
  }

  async function selectProject(pid, { initial = false } = {}) {
    if (!pid) return;
    st.projectId = pid; rememberProject(pid);
    st.projectLoading = true; st.projectError = '';
    if (!initial) render();
    try {
      const [detail, chars, imgs, chs] = await Promise.all([
        api.get(`/projects/${encodeURIComponent(pid)}`),
        api.get(`/projects/${encodeURIComponent(pid)}/characters`),
        api.get(`/projects/${encodeURIComponent(pid)}/images`),
        api.get(`/projects/${encodeURIComponent(pid)}/chapters`),
      ]);
      if (!isActive() || st.projectId !== pid) return;
      st.project = detail.project;
      st.characters = asArray(chars?.characters);
      st.images = asArray(imgs?.items);
      st.chapters = asArray(chs?.items);
      st.projectLoading = false;
      st.selectedCharId = st.characters[0]?.id || null;
      st.mode = 'character';
      st.imageOverride = ''; // 临时画图模型不跨作品保留（不落盘）
      st.scene = ''; st.hint = ''; st.chapterIds = []; st.chapterPickerOpen = false; st.chapterSearch = '';
      st.drawerOpen = false;
      st.sceneError = ''; st.sceneErrorCode = ''; st.genError = ''; st.genErrorCode = ''; st.projectError = '';
      st.resultId = null; st.resultEdit = { caption: '', sceneDescription: '' };
      st.galleryFilter = 'all';
      // 作品默认画风自动带出到画风输入框
      const def = st.project?.artStyle;
      st.stylePresetId = def?.presetId && st.presetMap.has(def.presetId) ? def.presetId : null;
      // 默认画风带出：输入框展示完整画风（预设提示词 + 自定义追加部分）；保存/生成时后端会区分预设与自定义
      st.stylePrompt = def ? (def.presetId && st.presetMap.has(def.presetId) ? [st.presetMap.get(def.presetId).prompt, def.stylePrompt || ''].filter(Boolean).join('，') : (def.stylePrompt || '')) : '';
      st.aspect = 'portrait';
      render();
    } catch (err) {
      if (!isActive()) return;
      st.projectLoading = false; st.projectError = errorText(err); render();
    }
  }

  async function refreshImages() {
    if (!st.projectId) return;
    try {
      const imgs = await api.get(`/projects/${encodeURIComponent(st.projectId)}/images`);
      if (!isActive()) return;
      st.images = asArray(imgs?.items);
      if (st.resultId && !st.images.some((x) => x.id === st.resultId)) { st.resultId = null; }
    } catch { /* 保留旧数据 */ }
  }
  async function refreshCharacters() {
    if (!st.projectId) return;
    try {
      const chars = await api.get(`/projects/${encodeURIComponent(st.projectId)}/characters`);
      if (!isActive()) return;
      st.characters = asArray(chars?.characters);
      if (!st.characters.some((c) => c.id === st.selectedCharId)) st.selectedCharId = st.characters[0]?.id || null;
    } catch { /* ignore */ }
  }
  async function refreshChapters() {
    if (!st.projectId) return;
    try {
      const chs = await api.get(`/projects/${encodeURIComponent(st.projectId)}/chapters`);
      if (!isActive()) return;
      st.chapters = asArray(chs?.items);
    } catch { /* ignore */ }
  }

  function setResult(image) {
    st.resultId = image.id;
    st.resultEdit = { caption: image.caption || '', sceneDescription: image.sceneDescription || '' };
  }

  // 新模型设置：按 channels + 能力判断；兼容旧字段（无 channels 时）
  function hasConfiguredCapability(settings, cap) {
    const chs = Array.isArray(settings?.channels) ? settings.channels : [];
    if (chs.length) return chs.some((ch) => ch.apiKeyConfigured && asArray(ch.models).some((m) => asArray(m.capabilities).includes(cap)));
    if (cap === 'text') return settings?.textModel?.apiKeyConfigured !== false;
    if (cap === 'image') return settings?.imageModel?.apiKeyConfigured !== false;
    return true;
  }
  function configuredImageModels() {
    const out = [];
    for (const ch of asArray(st.modelSettings?.channels)) {
      if (!ch.apiKeyConfigured) continue;
      for (const m of asArray(ch.models)) if (asArray(m.capabilities).includes('image')) out.push({ channelId: ch.id, channelName: ch.name, model: m.id });
    }
    return out;
  }
  function imageOverridePayload() {
    const raw = String(st.imageOverride || '');
    const i = raw.indexOf('|');
    if (i <= 0) return null;
    return { channelId: raw.slice(0, i), model: raw.slice(i + 1) };
  }
  function imageOverrideHtml() {
    const models = configuredImageModels();
    return `<div class="field art-temp-model"><label class="f-label" for="artImageOverride">本次画图模型 <span class="opt">仅本次有效 · 只列 image 能力模型，不改默认任务分配</span></label><select id="artImageOverride" class="input"><option value="">默认（按任务分配）</option>${models.map((m) => `<option value="${esc(m.channelId + '|' + m.model)}" ${st.imageOverride === m.channelId + '|' + m.model ? 'selected' : ''}>${esc(m.model)} · ${esc(m.channelName)}</option>`).join('')}</select></div>`;
  }

  // ------------------------------------------------------------------ 渲染
  function modelWarnHtml() {
    let html = '';
    if (!st.models.image) {
      html += `<div class="art-model-warn" role="alert">${icon('image')}<div class="grow"><b>画图模型未配置</b><div>暂时不能生成图片。请先到设置页填写画图模型（硅基流动预设）的 API Key 与模型名；配置后即可开始画图。</div></div><a class="btn primary sm" href="#/settings">${icon('sliders')} 去设置配置画图模型</a></div>`;
    }
    if (!st.models.text) {
      html += `<div class="art-model-warn soft" role="note">${icon('info')}<div class="grow"><b>文本模型未配置</b><div>「生成画面情节描述」暂不可用；你仍然可以直接手写画面情节描述，然后开始画图（也可以到设置页配置文本模型）。</div></div><a class="btn ghost sm" href="#/settings">去设置</a></div>`;
    }
    return html;
  }

  function charsHtml() {
    if (st.characters.length === 0) {
      return `<div class="art-char-empty">${icon('users')}<div><b>这部作品还没有人物</b><div class="tiny muted">先到创作台生成大纲，或根据已写章节提取人物；提取后即可按人物设定生成画面情节描述与画像。</div></div><button type="button" class="btn secondary sm" data-art-action="extract-characters" ${st.extractBusy ? 'disabled' : ''}>${st.extractBusy ? '<span class="spinner sm"></span> 提取中…' : `${icon('sparkles')} 提取人物`}</button></div>`;
    }
    return `<div class="art-chars">${st.characters.map((c) => `<button type="button" class="art-char ${st.selectedCharId === c.id ? 'active' : ''}" data-art-action="pick-character" data-id="${esc(c.id)}" aria-pressed="${st.selectedCharId === c.id}">
        ${c.hasImage && c.imageUrl ? `<img class="art-char-av" src="${esc(api.mediaUrl(c.imageUrl))}" alt="${esc(c.name)} 的形象图" loading="lazy">` : `<span class="art-char-av art-char-initial">${esc(charInitial(c.name))}</span>`}
        <span class="art-char-info"><b>${esc(c.name)}</b><span class="tag">${esc(c.role || '人物')}</span><span class="tiny muted">${esc(c.short || c.identity || '')}</span>${asArray(c.traits).length ? `<span class="art-char-traits">${c.traits.slice(0, 3).map((t) => `<span class="tag accent">${esc(t)}</span>`).join('')}</span>` : ''}</span>
      </button>`).join('')}</div>`;
  }

  function presetsHtml() {
    const groups = asArray(st.presets?.groups);
    if (groups.length === 0) return `<div class="tiny muted">画风预设加载失败，可直接填写画风提示词。</div>`;
    return groups.map((g) => `<div class="style-group"><div class="style-group-title">${esc(g.label)}</div><div class="style-chips">${asArray(g.presets).map((p) => `<button type="button" class="style-chip ${st.stylePresetId === p.id ? 'active' : ''}" data-art-action="pick-style" data-id="${esc(p.id)}" aria-pressed="${st.stylePresetId === p.id}" title="${esc(p.prompt)}">${esc(p.name)}</button>`).join('')}</div></div>`).join('');
  }

  function defaultStyleHtml() {
    const p = st.project; const def = p?.artStyle;
    return `<div class="art-default-style">
      <div class="grow">${def ? `<span class="tag ok">${icon('check')} 当前作品默认画风</span> <b>${esc(def.presetName || '自定义画风')}</b>${def.stylePrompt ? `<span class="tiny muted"> · ${esc(def.stylePrompt)}</span>` : ''}<div class="tiny muted">生成时若未另行选择画风，会自动带出此默认画风。</div>` : '<span class="tiny muted">这部作品还没有默认画风（可选）。设为默认后，之后为它画图会自动带出当前画风。</span>'}</div>
      <div class="row gap-6 wrap">
        <button type="button" class="btn ghost sm" data-art-action="save-default-style" ${st.defaultBusy || !(st.stylePresetId || st.stylePrompt.trim()) ? 'disabled' : ''} title="${!(st.stylePresetId || st.stylePrompt.trim()) ? '请先选择画风预设或填写画风提示词' : ''}">${st.defaultBusy ? '<span class="spinner sm"></span>' : icon('check')} 设为当前作品默认画风</button>
        ${def ? `<button type="button" class="btn ghost sm" data-art-action="clear-default-style" ${st.defaultBusy ? 'disabled' : ''}>${icon('x')} 清除默认画风</button>` : ''}
      </div>
    </div>`;
  }

  // ---------------------------------------------------------------- v0.5.0：配置摘要 / 生成设置抽屉 / 参考章节多选
  const MAX_REF_CHAPTERS = 5;
  function orderedChapters() {
    return [...st.chapters].sort((a, b) => (Number(a.index) || 0) - (Number(b.index) || 0));
  }
  /** 已选参考章节（按章号顺序、过滤掉不存在的）。 */
  function selectedRefChapters() {
    return orderedChapters().filter((c) => st.chapterIds.includes(c.id));
  }
  /** 已选章节按章号排序后的 id（最多 5）。 */
  function orderedRefIds() {
    return selectedRefChapters().map((c) => c.id);
  }
  function currentStyleLabel() {
    if (st.stylePresetId) return st.presetMap.get(st.stylePresetId)?.name || '预设画风';
    return st.stylePrompt.trim() ? '自定义画风' : '默认画风';
  }
  function aspectLabelOf(id) { const f = ASPECTS.find(([k]) => k === id); return f ? f[1] : '竖图'; }
  function configSummaryHtml() {
    const sel = selectedRefChapters();
    const who = st.mode === 'character'
      ? (st.characters.find((c) => c.id === st.selectedCharId)?.name || '未选人物')
      : '自由创作';
    const ref = st.mode === 'character' ? (sel.length ? `参考 ${sel.length} 章` : '仅参考大纲') : '直接描述';
    return `<span class="art-summary-item">${icon(st.mode === 'character' ? 'users' : 'sparkles')} ${st.mode === 'character' ? '人物画图' : '自由创作'} · ${esc(who)}</span><span class="art-summary-item">${esc(ref)}</span><span class="art-summary-item">${icon('image')} ${esc(currentStyleLabel())} · ${esc(aspectLabelOf(st.aspect))}</span><span class="art-summary-item">每次 1 张</span>`;
  }
  function chapterPickerListHtml() {
    const q = String(st.chapterSearch || '').trim().toLowerCase();
    const list = orderedChapters().filter((c) => {
      if (!q) return true;
      const label = `第 ${(Number(c.index) || 0) + 1} 章 ${c.title || ''}`.toLowerCase();
      return label.includes(q) || String((Number(c.index) || 0) + 1) === q;
    });
    if (!st.chapters.length) return '<div class="tiny muted art-ref-empty">这部作品还没有章节。</div>';
    if (!list.length) return '<div class="tiny muted art-ref-empty">没有匹配的章节。</div>';
    const groups = [];
    for (const c of list) {
      const key = c.volumeTitle || '正文';
      let g = groups.find((x) => x.title === key);
      if (!g) { g = { title: key, chapters: [] }; groups.push(g); }
      g.chapters.push(c);
    }
    const atMax = st.chapterIds.length >= MAX_REF_CHAPTERS;
    return groups.map((g) => `<div class="art-ref-group"><div class="art-ref-group-title">${esc(g.title)} <span class="tiny muted">${g.chapters.length} 章</span></div>${g.chapters.map((c) => {
      const checked = st.chapterIds.includes(c.id);
      const disabled = !checked && atMax;
      return `<label class="art-ref-option ${checked ? 'is-checked' : ''} ${disabled ? 'is-disabled' : ''}"><input type="checkbox" data-art-ref-chapter value="${esc(c.id)}" ${checked ? 'checked' : ''} ${disabled ? 'disabled' : ''}><span class="art-ref-no">${String((Number(c.index) || 0) + 1).padStart(2, '0')}</span><span class="art-ref-title">${esc(c.title || '未命名章节')}</span>${c.hasContent ? '' : '<span class="tag">待写</span>'}</label>`;
    }).join('')}</div>`).join('');
  }
  function chapterPickerHtml() {
    const sceneDisabled = st.mode === 'character' && st.characters.length === 0;
    const sel = selectedRefChapters();
    const atMax = sel.length >= MAX_REF_CHAPTERS;
    return `<div class="field art-ref-chapters">
      <div class="f-label">参考章节 <span class="opt">可多选，最多 ${MAX_REF_CHAPTERS} 章；不选＝只参考大纲</span></div>
      <button type="button" class="btn secondary art-ref-toggle" data-art-action="toggle-chapter-picker" aria-expanded="${st.chapterPickerOpen}" ${sceneDisabled ? 'disabled' : ''}>${icon('list')} 选择参考章节（可多选）<span class="tag">已选 ${sel.length}/${MAX_REF_CHAPTERS}</span></button>
      <div class="art-ref-chips" aria-label="已选参考章节">${sel.length ? sel.map((c) => `<span class="ref-chip"><span class="ref-chip-text">第 ${(Number(c.index) || 0) + 1} 章 ${esc(c.title || '')}</span><button type="button" class="ref-chip-x" data-art-action="remove-ref-chapter" data-id="${esc(c.id)}" aria-label="移除第 ${(Number(c.index) || 0) + 1} 章 ${esc(c.title || '')}" title="移除">×</button></span>`).join('') : '<span class="tiny muted">未选择：只参考人物设定与作品大纲。</span>'}</div>
      ${st.chapterPickerOpen ? `<div class="art-ref-picker" role="group" aria-label="参考章节多选">
        <input id="artChapterSearch" class="input sm" type="search" placeholder="搜索章节标题或章号…" value="${esc(st.chapterSearch)}" aria-label="搜索参考章节" ${sceneDisabled ? 'disabled' : ''}>
        <div class="art-ref-list" id="artRefList">${chapterPickerListHtml()}</div>
        <div class="tiny muted art-ref-note">按章号顺序读取所选章节正文摘录（每章 ≤1500 字，合计 ≤4500 字）；已达上限时需先移除已选章节才能再选。</div>
      </div>` : ''}
      ${atMax ? '<div class="field-note">已选满 5 章（上限）。点上方已选章节右侧的 × 可移除。</div>' : ''}
    </div>`;
  }
  function syncRefPickerDom() {
    // 局部刷新已选 chips 与列表（保留搜索框输入焦点）
    const host = container.querySelector('.art-ref-chapters'); if (!host) return;
    const sel = selectedRefChapters();
    const chips = host.querySelector('.art-ref-chips');
    if (chips) chips.innerHTML = sel.length ? sel.map((c) => `<span class="ref-chip"><span class="ref-chip-text">第 ${(Number(c.index) || 0) + 1} 章 ${esc(c.title || '')}</span><button type="button" class="ref-chip-x" data-art-action="remove-ref-chapter" data-id="${esc(c.id)}" aria-label="移除第 ${(Number(c.index) || 0) + 1} 章 ${esc(c.title || '')}" title="移除">×</button></span>`).join('') : '<span class="tiny muted">未选择：只参考人物设定与作品大纲。</span>';
    const tag = host.querySelector('.art-ref-toggle .tag');
    if (tag) tag.textContent = `已选 ${sel.length}/${MAX_REF_CHAPTERS}`;
    const list = host.querySelector('#artRefList');
    if (list) list.innerHTML = chapterPickerListHtml();
  }
  function drawerHtml() {
    if (!st.drawerOpen) return '';
    return `<div class="app-drawer-overlay art-drawer-overlay" data-art-action="close-drawer" aria-hidden="true"></div>
      <aside class="app-drawer art-drawer" id="artDrawerPanel" role="dialog" aria-modal="false" aria-label="生成设置">
        <div class="app-drawer-head"><h2 class="app-drawer-title">${icon('sliders')} 生成设置</h2><button type="button" class="icon-btn app-drawer-close" data-art-action="close-drawer" aria-label="收起生成设置" title="收起">${icon('x')}</button></div>
        <div class="app-drawer-body">${setupPanelHtml()}</div>
      </aside>`;
  }

  function setupPanelHtml() {
    const p = st.project;
    const isChar = st.mode === 'character';
    const sceneDisabled = isChar && st.characters.length === 0;
    const selected = st.characters.find((c) => c.id === st.selectedCharId) || null;
    return `<section class="art-panel card art-setup" aria-label="画图设置">
      <div class="art-step">
        <div class="art-step-head"><span class="art-step-no">1</span><b>画什么</b><div class="seg sm" role="group" aria-label="画图对象"><button type="button" class="${isChar ? 'active' : ''}" aria-pressed="${isChar}" data-art-action="set-mode" data-value="character">人物画图</button><button type="button" class="${!isChar ? 'active' : ''}" aria-pressed="${!isChar}" data-art-action="set-mode" data-value="freeform">自由创作</button></div></div>
        ${isChar ? `${charsHtml()}<div class="tiny muted art-mode-hint">${selected ? `已选人物：<b>${esc(selected.name)}</b>。画面情节描述会参考人物设定、作品大纲与参考章节。` : '点选一位主要人物；没有人物时可先「提取人物」。'}</div>` : `<div class="field"><label class="f-label" for="artScene">画面描述 <span class="opt">自由创作 · 直接写下你想要的画面</span></label><textarea id="artScene" class="input art-textarea" rows="4" maxlength="1200" placeholder="例如：雨夜霓虹下的少女撑着透明的伞，校服外套被风吹起，镜头从低处仰拍…">${esc(st.scene)}</textarea><div class="field-note">自由创作不关联人物与作品设定；可直接手写描述后「开始画图」，也可以先点下方「AI 帮我把描述写得更具体」。</div></div>`}
      </div>

      ${isChar ? `<div class="art-step">
        <div class="art-step-head"><span class="art-step-no">2</span><b>画面情节描述</b><span class="tiny muted">生成后可随意修改，以你写的为准</span></div>
        <div class="art-refs">
          ${chapterPickerHtml()}
          <div class="field"><label class="f-label" for="artHint">补充想法 <span class="opt">可选 · 最高优先</span></label><input id="artHint" class="input" type="text" maxlength="900" value="${esc(st.hint)}" placeholder="例如：站在雾港码头回望，手里捏着一封退信" ${sceneDisabled ? 'disabled' : ''}></div>
        </div>
        <div class="field"><label class="f-label" for="artScene">画面情节描述 <span class="opt">可编辑 · ≤1200 字</span></label><textarea id="artScene" class="input art-textarea" rows="4" maxlength="1200" placeholder="${sceneDisabled ? '先提取人物，或直接手写画面描述' : '点「生成画面情节描述」，或直接在这里写下你想要的画面…'}" ${sceneDisabled ? 'disabled' : ''}>${esc(st.scene)}</textarea></div>
        <div class="row gap-6 wrap art-scene-actions">
          <button type="button" class="btn secondary sm" data-art-action="gen-scene" ${st.sceneBusy || sceneDisabled ? 'disabled' : ''} title="${st.models.text ? '' : '文本模型未配置，可手写描述后画图'}">${st.sceneBusy ? '<span class="spinner sm"></span> 生成中…' : `${icon('sparkles')} 生成画面情节描述`}</button>
          <span class="tiny muted">AI 会参考所选人物设定、作品大纲、参考章节与你的补充想法，写一段约 80–200 字的画面情节描述（主体、动作、表情、服饰、场景、氛围、光线、构图）。</span>
        </div>
        ${st.sceneError ? `<div class="art-inline-error" role="alert">${icon('info')}<div class="grow"><b>生成画面情节描述失败</b><div>${esc(st.sceneError)}</div></div>${st.sceneErrorCode === 'MODEL_NOT_CONFIGURED' ? '<a class="btn secondary sm" href="#/settings">去设置</a>' : `<button type="button" class="btn secondary sm" data-art-action="gen-scene">${icon('refresh')} 重试</button>`}</div>` : ''}
      </div>` : `<div class="art-step">
        <div class="art-step-head"><span class="art-step-no">2</span><b>AI 写得更具体</b><span class="tiny muted">可选 · 不改你的核心描述</span></div>
        <div class="row gap-6 wrap"><button type="button" class="btn secondary sm" data-art-action="gen-scene" ${st.sceneBusy || !st.scene.trim() ? 'disabled' : ''}>${st.sceneBusy ? '<span class="spinner sm"></span> 生成中…' : `${icon('sparkles')} AI 帮我把描述写得更具体`}</button><span class="tiny muted">把上面的描述扩写成更具体的画面情节描述（动作、服饰、环境、光线、构图），之后仍可继续修改。</span></div>
        ${st.sceneError ? `<div class="art-inline-error" role="alert">${icon('info')}<div class="grow"><b>AI 润色失败</b><div>${esc(st.sceneError)}</div></div>${st.sceneErrorCode === 'MODEL_NOT_CONFIGURED' ? '<a class="btn secondary sm" href="#/settings">去设置</a>' : `<button type="button" class="btn secondary sm" data-art-action="gen-scene">${icon('refresh')} 重试</button>`}</div>` : ''}
      </div>`}

      <div class="art-step">
        <div class="art-step-head"><span class="art-step-no">3</span><b>画风</b><span class="tiny muted">点预设填入提示词，可自由改写/追加；<b>你的画风提示词优先级最高</b></span></div>
        ${defaultStyleHtml()}
        <div class="art-style-groups">${presetsHtml()}</div>
        <div class="field"><label class="f-label" for="artStylePrompt">画风提示词 <span class="opt">可选 · ≤500 字${st.stylePresetId ? ` · 当前预设：${esc(st.presetMap.get(st.stylePresetId)?.name || '')}` : (st.stylePrompt ? ' · 自定义画风' : '')}</span></label><textarea id="artStylePrompt" class="input" rows="2" maxlength="500" placeholder="点上面的预设会自动填入，也可以自己写或追加：如「柔和的青蓝色调，胶片颗粒，留白多」">${esc(st.stylePrompt)}</textarea></div>
      </div>

      <div class="art-step">
        <div class="art-step-head"><span class="art-step-no">4</span><b>画幅与开始</b><span class="tiny muted">最终提示词 = 画面情节描述 + 画风 + 人物设定 + 画质约束</span></div>
        ${imageOverrideHtml()}
        <div class="art-aspect-row">
          <div class="seg sm" role="group" aria-label="画幅">${ASPECTS.map(([id, label, size]) => `<button type="button" class="${st.aspect === id ? 'active' : ''}" aria-pressed="${st.aspect === id}" data-art-action="set-aspect" data-value="${id}" title="${size}">${label} <span class="tiny muted">${size}</span></button>`).join('')}</div>
          <button type="button" class="btn primary art-generate" data-art-action="generate" ${st.genBusy || !st.models.image ? 'disabled' : ''}>${st.genBusy ? '<span class="spinner sm"></span> 正在画图…' : `${icon('sparkles')} 开始画图`}</button>
        </div>
        <div class="tiny muted art-gen-hint">${st.genBusy ? '正在调用画图模型（约 10–60 秒），请稍候；每次只生成一张并保存到本项目图片库。' : (!st.models.image ? '画图模型未配置：请到设置页配置后回来画图。' : (st.scene.trim() ? '每次点击只生成一张、只调用一次图像模型；画好后可放大、改图注/情节描述、重画、下载、删除或插入章节。' : '写好画面情节描述（或先点「生成画面情节描述」）后，点「开始画图」。每次只生成一张。'))}</div>
        ${st.genError ? `<div class="art-inline-error" role="alert">${icon('info')}<div class="grow"><b>画图失败</b><div>${esc(st.genError)}</div></div>${st.genErrorCode === 'IMAGE_MODEL_NOT_CONFIGURED' ? '<a class="btn secondary sm" href="#/settings">去设置配置画图模型</a>' : `<button type="button" class="btn secondary sm" data-art-action="generate">${icon('refresh')} 重试</button>`}</div>` : ''}
      </div>
    </section>`;
  }

  function resultCardHtml() {
    const img = st.images.find((x) => x.id === st.resultId);
    if (!img) {
      return `<div class="art-result-empty">${icon('image')}<h3>还没有生成结果</h3><p>左侧选一位人物（或切到「自由创作」），写好画面情节描述，点「开始画图」。生成结果会显示在这里，并同步保存到下方项目图片库。</p></div>`;
    }
    const dims = img.width && img.height ? `${img.width}×${img.height}` : '';
    return `<div class="art-result" data-result-id="${esc(img.id)}">
      <div class="art-result-head"><div class="row gap-6 wrap"><span class="tag accent">最新生成</span><span class="tag">${esc(kindLabel(img))}</span>${img.styleName ? `<span class="tag">${esc(img.styleName)}</span>` : ''}${dims ? `<span class="tag">${esc(dims)}</span>` : ''}<span class="tiny muted">${esc(timeAgo(img.createdAt))}</span></div></div>
      <button type="button" class="art-result-img" data-art-action="zoom-image" data-id="${esc(img.id)}" title="点击放大查看" aria-label="放大查看图片"><img src="${esc(api.mediaUrl(img.url))}" alt="${esc(img.caption || img.sceneDescription || '生成的图片')}"></button>
      <div class="art-result-fields">
        <div class="field"><label class="f-label" for="artResCaption">图注 <span class="opt">≤300 字 · 默认作为插入章节的图片说明</span></label><input id="artResCaption" class="input" type="text" maxlength="300" value="${esc(st.resultEdit.caption)}" placeholder="给这张图起个图注"></div>
        <div class="field"><label class="f-label" for="artResScene">画面情节描述 <span class="opt">可编辑 · 持久化保存</span></label><textarea id="artResScene" class="input" rows="3" maxlength="1500">${esc(st.resultEdit.sceneDescription)}</textarea></div>
      </div>
      <div class="art-result-actions">
        <button type="button" class="btn primary sm" data-art-action="save-result" ${st.resultEditBusy ? 'disabled' : ''}>${st.resultEditBusy ? '<span class="spinner sm"></span>' : icon('check')} 保存图注/描述</button>
        <button type="button" class="btn secondary sm" data-art-action="redraw" ${st.genBusy ? 'disabled' : ''} title="按已保存的画面情节描述与画风再生成一张">${icon('refresh')} 重画</button>
        <button type="button" class="btn ghost sm" data-art-action="copy-scene">${icon('copy')} 复制描述</button>
        <button type="button" class="btn ghost sm" data-art-action="download-image" data-id="${esc(img.id)}">${icon('download')} 下载</button>
        <button type="button" class="btn secondary sm" data-art-action="open-insert" data-id="${esc(img.id)}">${icon('plus')} 插入到章节</button>
        <button type="button" class="btn danger-outline sm" data-art-action="delete-image" data-id="${esc(img.id)}">${icon('trash')} 删除</button>
      </div>
    </div>`;
  }

  function filteredImages() {
    if (st.galleryFilter === 'all') return st.images;
    return st.images.filter((img) => imageKind(img) === st.galleryFilter);
  }

  function galleryHtml() {
    const counts = { all: st.images.length, character: 0, freeform: 0, upload: 0 };
    for (const img of st.images) counts[imageKind(img)]++;
    const list = filteredImages();
    const cards = list.map((img) => {
      const kind = imageKind(img);
      const ch = img.characterId ? st.characters.find((c) => c.id === img.characterId) : null;
      const caption = img.caption || img.sceneDescription || '（还没有图注）';
      return `<button type="button" class="art-card" data-art-action="open-image" data-id="${esc(img.id)}" title="点击查看详情">
        <span class="art-card-thumb"><img src="${esc(api.mediaUrl(img.url))}" alt="${esc(caption)}" loading="lazy"><span class="art-card-badge kind-${kind}">${esc(kindLabel(img))}</span>${img.source === 'character' ? '<span class="art-card-badge right">人物形象图</span>' : ''}</span>
        <span class="art-card-body"><span class="art-card-cap">${esc(caption)}</span><span class="art-card-meta">${ch ? `${esc(ch.name)} · ` : ''}${esc(timeAgo(img.createdAt))}${img.width && img.height ? ` · ${img.width}×${img.height}` : ''}</span></span>
      </button>`;
    }).join('');
    return `<section class="art-panel card art-gallery" id="artGallery" aria-label="项目图片库">
      <div class="art-gallery-head">
        <div><h2 class="art-section-title">${icon('image')} 项目图片库 <span class="tag">${st.images.length} 张</span></h2><p class="tiny muted art-section-sub">本作品的全部图片：AI 人物图 / 自由创作 / 本地上传 / 人物形象图。点任意图片查看大图、编辑图注与情节描述、重画、下载、删除或插入章节。</p></div>
        <div class="row gap-6 wrap art-gallery-tools">
          <div class="chips" role="group" aria-label="图片筛选">${FILTERS.map(([k, l]) => `<button type="button" class="chip-btn ${st.galleryFilter === k ? 'active' : ''}" data-art-action="filter-gallery" data-value="${k}" aria-pressed="${st.galleryFilter === k}">${l} <span class="tiny">${counts[k] || 0}</span></button>`).join('')}</div>
          <input type="file" id="artUpload" accept="image/png,image/jpeg,image/webp" hidden>
          <button type="button" class="btn secondary sm" data-art-action="upload-trigger" ${st.uploadBusy ? 'disabled' : ''}>${st.uploadBusy ? '<span class="spinner sm"></span> 上传中…' : `${icon('upload')} 上传本地图片`}</button>
        </div>
      </div>
      ${list.length ? `<div class="art-gallery-grid">${cards}</div>` : (st.images.length === 0
    ? `<div class="art-gallery-empty">${icon('image')}<h3>图片库还是空的</h3><p>在上方选人物或自由创作，生成第一张图片；也可以点「上传本地图片」把已有图片收进来（PNG / JPG / WEBP，≤8MB）。</p></div>`
    : `<div class="art-gallery-empty small">${icon('info')}<p>这个筛选下还没有图片。试试切换到「全部」。</p></div>`)}
    </section>`;
  }

  function pageHtml() {
    if (st.loading) return `<div class="page art-page"><div class="loading-block"><span class="spinner"></span> 正在打开画图工坊…</div></div>`;
    if (st.fatal) return `<div class="page art-page"><div class="card">${emptyState('info', '画图工坊加载失败', st.fatal, `<button type="button" class="btn primary" data-art-action="reload">${icon('refresh')} 重试</button>`)}</div></div>`;
    if (!st.works.length) {
      return `<div class="page art-page"><div class="page-head"><div><h1 class="page-title">${icon('image')} 画图工坊</h1><p class="page-sub">把作品里的人物与瞬间，画成一幅幅可插入章节的插画。</p></div></div>
        <div class="card">${emptyState('image', '还没有可画的作品', '画图工坊按作品保存图片库与人物。先到「我的作品」新建一部作品（生成大纲后会有主要人物，也可以自由创作），再回来画图。', `<div class="row wrap justify-center"><a class="btn primary" href="#/works">${icon('pen')} 去新建作品</a></div>`)}</div></div>`;
    }
    const p = st.project;
    return `<div class="page art-page">
      <div class="page-head art-head">
        <div><h1 class="page-title">${icon('image')} 画图工坊</h1><p class="page-sub">给作品人物或自由创作出图：AI 先写可编辑的画面情节描述，再按你选的画风生成；结果保存到项目图片库，可插入章节。</p></div>
        <div class="art-project-pick">
          <label class="f-label" for="artProject">当前作品</label>
          <select id="artProject" class="input" aria-label="选择作品">${st.works.map((w) => `<option value="${esc(w.id)}" ${w.id === st.projectId ? 'selected' : ''}>${esc(w.title)}${w.genre ? `（${esc(w.genre)}）` : ''}</option>`).join('')}</select>
          ${st.projectId ? `<a class="btn ghost sm" href="#/work/${encodeURIComponent(st.projectId)}">${icon('pen')} 去创作台</a>` : ''}
        </div>
      </div>
      ${modelWarnHtml()}
      ${st.projectError ? `<div class="import-error" role="alert">${icon('info')}<div class="grow"><b>作品数据加载失败</b><div>${esc(st.projectError)}</div></div><button type="button" class="btn secondary sm" data-art-action="reload-project">${icon('refresh')} 重试</button></div>` : ''}
      ${(!p || st.projectLoading) ? `<div class="loading-block"><span class="spinner"></span> 正在读取作品、人物与图片库…</div>` : `
        <div class="art-summary-bar card">
          <div class="art-summary-main"><span class="art-summary-label">${icon('sliders')} 当前配置</span><div class="art-summary-items">${configSummaryHtml()}</div></div>
          <button type="button" class="btn secondary art-drawer-toggle" data-art-action="toggle-drawer" aria-expanded="${st.drawerOpen}" aria-controls="artDrawerPanel">${icon('sliders')} ${st.drawerOpen ? '收起生成设置' : '生成设置'}</button>
        </div>
        <div class="art-layout art-layout-single">
          <section class="art-panel card art-result-panel" id="artResultPanel" aria-label="生成结果">
            <div class="art-result-topbar">
              <div><h2 class="art-section-title">${icon('image')} 生成结果</h2><p class="tiny muted art-section-sub">每次点击「开始画图 / 重画」只生成一张图片、只调用一次图像模型；失败会给出错误提示，不会产生多张候选。</p></div>
              <div class="row gap-8 wrap art-result-primary">
                <button type="button" class="btn primary" data-art-action="generate" ${st.genBusy || !st.models.image ? 'disabled' : ''}>${st.genBusy ? '<span class="spinner sm"></span> 正在画图…' : `${icon('sparkles')} 开始画图`}</button>
                ${st.images.some((x) => x.id === st.resultId) ? `<button type="button" class="btn secondary" data-art-action="redraw" ${st.genBusy ? 'disabled' : ''} title="按已保存的画面情节描述与画风再生成一张">${icon('refresh')} 重画</button>` : ''}
              </div>
            </div>
            ${resultCardHtml()}
          </section>
          ${galleryHtml()}
        </div>
        ${drawerHtml()}
      `}
    </div>`;
  }

  function render() {
    if (!isActive()) return;
    container.innerHTML = pageHtml();
  }

  // ------------------------------------------------------------------ 动作
  function updateSceneCount() { const c = container.querySelector('#artSceneCount'); if (c) c.textContent = `${st.scene.length}/1200`; }
  function syncGenerateBtn() {
    container.querySelectorAll('[data-art-action="generate"]').forEach((btn) => { btn.disabled = Boolean(st.genBusy || !st.models.image); });
    const polish = container.querySelector('[data-art-action="gen-scene"]');
    if (polish && st.mode === 'freeform') polish.disabled = Boolean(st.sceneBusy || !st.scene.trim());
  }

  async function genScene() {
    if (st.sceneBusy || !st.projectId) return;
    st.sceneError = ''; st.sceneErrorCode = '';
    if (st.mode === 'character') {
      if (!st.selectedCharId) { toast('请先选择一位人物', 'warn'); return; }
    } else if (!st.scene.trim()) { toast('请先写下画面描述，再让 AI 写得更具体', 'warn'); return; }
    if (st.scene.trim().length > 1200) { toast('画面情节描述不能超过 1200 字', 'warn'); return; }
    const refIds = orderedRefIds();
    const body = st.mode === 'character'
      ? { characterId: st.selectedCharId, ...(refIds.length ? { chapterIds: refIds } : {}), ...(st.hint.trim() ? { hint: st.hint.trim() } : {}) }
      : { freeform: true, hint: st.scene.trim() };
    st.sceneBusy = true; render();
    try {
      const r = await api.post(`/projects/${encodeURIComponent(st.projectId)}/scene-description`, body);
      if (!isActive()) return;
      st.sceneBusy = false;
      st.scene = r.sceneDescription || '';
      st.sceneError = ''; st.sceneErrorCode = '';
      if (!st.models.text) st.models.text = true;
      render();
      toast(st.mode === 'character' ? '画面情节描述已生成，你可以随意修改后再画图' : '已把描述写得更具体，可继续修改后再画图', 'success');
    } catch (err) {
      if (!isActive()) return;
      st.sceneBusy = false; st.sceneError = errorText(err); st.sceneErrorCode = err?.code || '';
      if (err?.code === 'MODEL_NOT_CONFIGURED') st.models.text = false;
      render();
      toast(st.sceneError, 'error');
    }
  }

  async function saveDefaultStyle() {
    if (st.defaultBusy) return;
    if (!st.stylePresetId && !st.stylePrompt.trim()) { toast('请先选择画风预设或填写画风提示词', 'warn'); return; }
    st.defaultBusy = true; render();
    try {
      const r = await api.put(`/projects/${encodeURIComponent(st.projectId)}/art-style`, { stylePreset: st.stylePresetId, stylePrompt: st.stylePrompt.trim() });
      if (!isActive()) return;
      st.defaultBusy = false;
      if (r.project) st.project = { ...st.project, ...r.project };
      render();
      toast('已设为当前作品默认画风；之后为这部作品画图会自动带出', 'success');
      store.invalidate('works');
    } catch (err) {
      if (!isActive()) return;
      st.defaultBusy = false; render(); toast(errorText(err), 'error');
    }
  }

  async function clearDefaultStyle() {
    if (st.defaultBusy) return;
    st.defaultBusy = true; render();
    try {
      const r = await api.put(`/projects/${encodeURIComponent(st.projectId)}/art-style`, { stylePreset: null, stylePrompt: '' });
      if (!isActive()) return;
      st.defaultBusy = false;
      if (r.project) st.project = { ...st.project, ...r.project };
      render();
      toast('已清除当前作品默认画风', 'success');
      store.invalidate('works');
    } catch (err) { if (!isActive()) return; st.defaultBusy = false; render(); toast(errorText(err), 'error'); }
  }

  function afterGenerateError(err) {
    st.genError = errorText(err); st.genErrorCode = err?.code || '';
    if (err?.code === 'IMAGE_MODEL_NOT_CONFIGURED') st.models.image = false;
  }

  async function generate() {
    if (st.genBusy || !st.projectId) return;
    if (!st.models.image) { toast('画图模型未配置：请先到设置页配置画图模型', 'warn'); return; }
    if (st.mode === 'character' && !st.selectedCharId) { toast('请先选择一位人物（或切到「自由创作」）', 'warn'); return; }
    const scene = st.scene.trim();
    if (!scene) { toast(st.mode === 'character' ? '请先生成或手写画面情节描述' : '请先写下画面描述', 'warn'); return; }
    if (scene.length > 1200) { toast('画面情节描述不能超过 1200 字', 'warn'); return; }
    st.genBusy = true; st.genError = ''; st.genErrorCode = ''; render();
    try {
      const body = {
        sceneDescription: scene,
        stylePreset: st.stylePresetId,
        stylePrompt: st.stylePrompt.trim(),
        aspect: st.aspect,
        ...(st.mode === 'freeform' ? { freeform: true } : { characterId: st.selectedCharId }),
      };
      const imageOverride = imageOverridePayload();
      if (imageOverride) body.override = imageOverride; // 仅本次有效，不落盘
      const r = await api.post(`/projects/${encodeURIComponent(st.projectId)}/images/generate`, body);
      if (!isActive()) return;
      st.genBusy = false;
      await refreshImages();
      const img = st.images.find((x) => x.id === r.image?.id) || r.image;
      if (img) setResult(img);
      if (r.meta?.fallbackUsed) toast('主画图模型不可用，已自动使用备用模型生成', 'info');
      render();
      const m = r.meta || {};
      toast(`图片已生成并保存到项目图片库${m.width && m.height ? `（${m.width}×${m.height}）` : ''}${m.size ? ` · ${m.size}` : ''}`, 'success');
    } catch (err) {
      if (!isActive()) return;
      st.genBusy = false; afterGenerateError(err); render(); toast(st.genError, 'error', { timeoutMs: 6000 });
    }
  }

  async function saveResult() {
    const img = st.images.find((x) => x.id === st.resultId); if (!img || st.resultEditBusy) return;
    if (st.resultEdit.caption.length > 300) { toast('图注不能超过 300 字', 'warn'); return; }
    if (st.resultEdit.sceneDescription.length > 1200) { toast('画面情节描述不能超过 1200 字', 'warn'); return; }
    st.resultEditBusy = true; render();
    try {
      const r = await api.patch(`/projects/${encodeURIComponent(st.projectId)}/images/${encodeURIComponent(img.id)}`, { caption: st.resultEdit.caption, sceneDescription: st.resultEdit.sceneDescription });
      if (!isActive()) return;
      st.resultEditBusy = false;
      st.images = st.images.map((x) => (x.id === img.id ? r.image : x));
      setResult(r.image); render();
      toast('图注与画面情节描述已保存', 'success');
    } catch (err) { if (!isActive()) return; st.resultEditBusy = false; render(); toast(errorText(err), 'error'); }
  }

  async function redrawRecord(record) {
    if (!record || st.genBusy) return;
    if (!st.models.image) { toast('画图模型未配置：请先到设置页配置画图模型', 'warn'); return; }
    st.genBusy = true; st.genError = ''; st.genErrorCode = ''; render();
    try {
      const body = {
        sceneDescription: record.sceneDescription || record.prompt || '',
        stylePreset: record.stylePresetId || null,
        stylePrompt: record.stylePrompt || '',
        aspect: record.aspect || 'portrait',
        ...(record.characterId ? { characterId: record.characterId } : { freeform: true }),
        ...(record.source === 'character' && record.characterId ? { asPortrait: true } : {}),
        ...(record.caption && record.source !== 'character' ? { caption: record.caption } : {}),
      };
      const imageOverride = imageOverridePayload();
      if (imageOverride) body.override = imageOverride; // 当前临时画图模型（仅本次会话）
      if (!body.sceneDescription.trim()) { st.genBusy = false; render(); toast('这张图片没有可用的画面情节描述，无法重画', 'warn'); return; }
      const r = await api.post(`/projects/${encodeURIComponent(st.projectId)}/images/generate`, body);
      if (!isActive()) return;
      st.genBusy = false;
      await refreshImages();
      if (r.character) await refreshCharacters();
      const img = st.images.find((x) => x.id === r.image?.id) || r.image;
      if (img) setResult(img);
      render();
      if (r.meta?.fallbackUsed) toast('主画图模型不可用，已自动使用备用模型生成', 'info');
      toast('已按相同描述与画风重画，并保存为新图片', 'success');
    } catch (err) { if (!isActive()) return; st.genBusy = false; afterGenerateError(err); render(); toast(st.genError, 'error', { timeoutMs: 6000 }); }
  }

  async function deleteRecord(id) {
    const img = st.images.find((x) => x.id === id); if (!img) return;
    const ok = await confirmDialog({ title: '删除这张图片？', text: `将从项目图片库删除这张图片（${img.caption || '无图注'}），若它是人物形象图会同时解除引用；章节里的失效图片标记会在读取/保存/导出时自动清理，此操作不可恢复。`, confirmText: '删除图片', danger: true });
    if (!ok) return;
    try {
      await api.del(`/projects/${encodeURIComponent(st.projectId)}/images/${encodeURIComponent(id)}`);
      if (!isActive()) return;
      st.images = st.images.filter((x) => x.id !== id);
      if (st.resultId === id) { st.resultId = null; st.resultEdit = { caption: '', sceneDescription: '' }; }
      await refreshCharacters();
      render(); toast('图片已删除', 'success');
    } catch (err) { toast(errorText(err), 'error'); }
  }

  async function uploadLocal(file) {
    if (!file || st.uploadBusy) return;
    if (!/^image\/(png|jpeg|webp)$/i.test(file.type || '')) { toast('仅支持 PNG / JPG / WEBP 图片', 'warn'); return; }
    if (file.size > 8 * 1024 * 1024) { toast('图片过大（上限约 8MB）', 'warn'); return; }
    st.uploadBusy = true; render();
    try {
      const fd = new FormData(); fd.append('file', file, file.name || 'image');
      const r = await api.upload(`/projects/${encodeURIComponent(st.projectId)}/images`, fd);
      if (!isActive()) return;
      st.uploadBusy = false;
      await refreshImages();
      render();
      toast(`已上传并加入图片库：${r.image?.caption || file.name || '本地图片'}`, 'success');
    } catch (err) { if (!isActive()) return; st.uploadBusy = false; render(); toast(errorText(err), 'error'); }
  }

  async function downloadRecord(img) {
    if (!img) return;
    try {
      const ext = img.mime === 'image/jpeg' ? 'jpg' : img.mime === 'image/webp' ? 'webp' : 'png';
      const fallback = `${safeFileBase(img.caption || img.sceneDescription || 'art', 'art')}.${ext}`;
      const r = await downloadWithAuth(img.url, { fallbackName: fallback });
      if (!r?.desktop) toast(`已开始下载：${r.filename}`, 'success');
    } catch (err) { toast(errorText(err), 'error'); }
  }

  function openLightbox(id) {
    const img = st.images.find((x) => x.id === id); if (!img) return;
    openModal({
      className: 'modal-wide modal-art-lightbox', ariaLabel: '查看大图',
      html: `<div class="modal-head"><div><h2 class="modal-title">${esc(img.caption || '图片预览')}</h2><p class="modal-sub">${esc(kindLabel(img))}${img.width && img.height ? ` · ${img.width}×${img.height}` : ''}</p></div><button type="button" class="icon-btn" data-lightbox-close aria-label="关闭">${icon('x')}</button></div>
        <div class="modal-body art-lightbox-body"><img src="${esc(api.mediaUrl(img.url))}" alt="${esc(img.caption || img.sceneDescription || '大图')}"></div>
        <div class="modal-foot"><button type="button" class="btn ghost" data-lightbox-close>关闭</button></div>`,
      onMount(el) { el.addEventListener('click', (ev) => { if (ev.target.closest('[data-lightbox-close]') || ev.target.closest('.art-lightbox-body img')) closeModal(); }); },
    });
  }

  function openImageDetail(id) {
    let el = null; let img = st.images.find((x) => x.id === id); if (!img) return;
    let caption = img.caption || ''; let scene = img.sceneDescription || ''; let busy = false; let err = '';
    const html = () => {
      const ch = img.characterId ? st.characters.find((c) => c.id === img.characterId) : null;
      const dims = img.width && img.height ? `${img.width}×${img.height}` : '—';
      return `<div class="modal-head"><div><h2 class="modal-title">图片详情 <span class="tag accent">${esc(kindLabel(img))}</span>${img.source === 'character' ? '<span class="tag">人物形象图</span>' : ''}</h2><p class="modal-sub">${ch ? `${esc(ch.name)} · ` : ''}${esc(fmtDateTime(img.createdAt))}${img.model ? ` · ${esc(img.model)}` : ''} · ${img.width && img.height ? `${dims} · ` : ''}${fmtNum(img.bytes || 0)} 字节</p></div><button type="button" class="icon-btn" data-art-detail="close" aria-label="关闭" ${busy ? 'disabled' : ''}>${icon('x')}</button></div>
        <div class="modal-body art-detail-body">
          <div class="art-detail-left">
            <div class="art-detail-img"><img src="${esc(api.mediaUrl(img.url))}" alt="${esc(img.caption || img.sceneDescription || '图片')}"></div>
            <div class="art-detail-chips">${img.styleName ? `<span class="tag">画风：${esc(img.styleName)}</span>` : ''}${img.aspect ? `<span class="tag">${img.aspect === 'portrait' ? '竖图' : img.aspect === 'square' ? '方图' : '横图'}</span>` : ''}${img.fallbackUsed ? '<span class="tag warn">备用模型</span>' : ''}${img.characterId ? '<span class="tag">关联人物</span>' : ''}</div>
          </div>
          <div class="art-detail-right">
            ${err ? `<div class="import-error" role="alert">${icon('info')}<div>${esc(err)}</div></div>` : ''}
            <div class="field"><label class="f-label" for="artDetailCaption">图注 <span class="opt">≤300 字 · 插入章节默认图片说明</span></label><input id="artDetailCaption" class="input" type="text" maxlength="300" value="${esc(caption)}" placeholder="给这张图起个图注" ${busy ? 'disabled' : ''}></div>
            <div class="field"><label class="f-label" for="artDetailScene">画面情节描述 <span class="opt">可编辑 · ≤1200 字</span></label><textarea id="artDetailScene" class="input" rows="5" maxlength="1200" placeholder="这张图的情节/画面描述" ${busy ? 'disabled' : ''}>${esc(scene)}</textarea></div>
            ${img.prompt ? `<details class="ev art-prompt-details"><summary>查看最终画图提示词（prompt）</summary><div class="art-prompt-text">${esc(img.prompt)}</div></details>` : ''}
            <div class="row gap-6 wrap art-detail-actions">
              <button type="button" class="btn primary sm" data-art-detail="save" ${busy ? 'disabled' : ''}>${busy === 'save' ? '<span class="spinner sm"></span>' : icon('check')} 保存图注/描述</button>
              <button type="button" class="btn secondary sm" data-art-detail="redraw" ${busy ? 'disabled' : ''} title="按已保存的画面情节描述与画风再画一张">${icon('refresh')} 重画</button>
              <button type="button" class="btn ghost sm" data-art-detail="copy" ${busy ? 'disabled' : ''}>${icon('copy')} 复制描述</button>
              <button type="button" class="btn ghost sm" data-art-detail="download" ${busy ? 'disabled' : ''}>${icon('download')} 下载</button>
              <button type="button" class="btn secondary sm" data-art-detail="insert" ${busy ? 'disabled' : ''}>${icon('plus')} 插入到章节</button>
              <button type="button" class="btn danger-outline sm" data-art-detail="delete" ${busy ? 'disabled' : ''}>${icon('trash')} 删除</button>
            </div>
            <div class="tiny muted">「重画」使用已保存的画面情节描述与画风；想改描述再重画时请先点「保存图注/描述」。</div>
          </div>
        </div>
        <div class="modal-foot"><button type="button" class="btn ghost" data-art-detail="close" ${busy ? 'disabled' : ''}>关闭</button></div>`;
    };
    const paint = () => { if (el) el.innerHTML = html(); };
    openModal({
      className: 'modal-wide modal-art-detail', ariaLabel: '图片详情', html: html(),
      onMount(node) {
        el = node;
        node.addEventListener('input', (ev) => {
          if (ev.target.id === 'artDetailCaption') caption = ev.target.value;
          if (ev.target.id === 'artDetailScene') scene = ev.target.value;
        });
        node.addEventListener('click', async (ev) => {
          const b = ev.target.closest('[data-art-detail]'); if (!b || b.disabled) return;
          const action = b.dataset.artDetail;
          if (action === 'close') { if (!busy) closeModal(); return; }
          if (action === 'copy') { copyWithToast(scene || caption || '', '画面情节描述已复制'); return; }
          if (action === 'download') { downloadRecord(img); return; }
          if (action === 'save') {
            if (busy) return;
            if (caption.length > 300) { err = '图注不能超过 300 字'; paint(); return; }
            if (scene.length > 1200) { err = '画面情节描述不能超过 1200 字'; paint(); return; }
            busy = 'save'; err = ''; paint();
            try {
              const r = await api.patch(`/projects/${encodeURIComponent(st.projectId)}/images/${encodeURIComponent(img.id)}`, { caption, sceneDescription: scene });
              img = r.image; caption = img.caption || ''; scene = img.sceneDescription || '';
              st.images = st.images.map((x) => (x.id === img.id ? img : x));
              if (st.resultId === img.id) setResult(img);
              busy = false; paint(); render(); toast('图注与画面情节描述已保存', 'success');
            } catch (e) { busy = false; err = errorText(e); paint(); toast(err, 'error'); }
            return;
          }
          if (action === 'delete') {
            closeModal(); await deleteRecord(img.id); return;
          }
          if (action === 'redraw') {
            const rec = img; closeModal(); await redrawRecord(rec); return;
          }
          if (action === 'insert') {
            const rec = img; closeModal(); await openInsertModal(rec.id); return;
          }
        });
      },
      onClose() { el = null; },
    });
  }

  async function openInsertModal(imageId) {
    let img = st.images.find((x) => x.id === imageId); if (!img) return;
    await refreshChapters();
    let chapters = st.chapters.filter((c) => c.id);
    let el = null; let selected = chapters.find((c) => c.hasContent)?.id || chapters[0]?.id || ''; let busy = false; let err = '';
    const captionDefault = img.caption || img.sceneDescription || '';
    const html = () => {
      if (!chapters.length) {
        return `<div class="modal-head"><div><h2 class="modal-title">插入到章节</h2><p class="modal-sub">把图片作为插图插入章节正文，并生成新版本。</p></div><button type="button" class="icon-btn" data-insert-action="cancel" aria-label="关闭">${icon('x')}</button></div>
          <div class="modal-body">${emptyState('book-open', '这部作品还没有章节', '请先到创作台生成大纲（章节目录会出现在左侧），之后就可以把图片插入到章节了。', `<div class="row wrap justify-center"><a class="btn primary" href="#/work/${encodeURIComponent(st.projectId)}">${icon('pen')} 去创作台</a></div>`)}</div>
          <div class="modal-foot"><button type="button" class="btn ghost" data-insert-action="cancel">关闭</button></div>`;
      }
      return `<div class="modal-head"><div><h2 class="modal-title">插入图片到章节</h2><p class="modal-sub">选择目标章节，图片会以独占行的图片标记追加到该章文末，并保存为新版本；之后可在创作台章节编辑里微调位置、图注与宽度。</p></div><button type="button" class="icon-btn" data-insert-action="cancel" aria-label="关闭" ${busy ? 'disabled' : ''}>${icon('x')}</button></div>
        <div class="modal-body art-insert-body">
          ${err ? `<div class="import-error" role="alert">${icon('info')}<div>${esc(err)}</div></div>` : ''}
          <div class="art-insert-preview"><img src="${esc(api.mediaUrl(img.url))}" alt="${esc(img.caption || '待插入图片')}"><div><b>${esc(img.caption || '（无图注）')}</b><div class="tiny muted">默认图片说明：${esc((captionDefault || '插图').slice(0, 60))}${captionDefault.length > 60 ? '…' : ''}</div></div></div>
          <div class="field"><label class="f-label" for="artInsertChapter">目标章节</label><select id="artInsertChapter" class="input" ${busy ? 'disabled' : ''}>${chapters.map((c) => `<option value="${esc(c.id)}" ${selected === c.id ? 'selected' : ''}>第 ${(Number(c.index) || 0) + 1} 章 ${esc(c.title || '未命名章节')} · ${(c.status === 'done' ? '已写' : c.status === 'draft' ? '草稿' : '待写')}${c.wordCount ? ` · ${fmtNum(c.wordCount)} 字` : ''}</option>`).join('')}</select></div>
          <div class="field-note">插入位置：<b>本章文末</b>（追加独占行 <code>![图片说明](img:&lt;图片ID&gt;)&#123;width=medium&#125;</code>）。插图与图注不计入章节字数。</div>
        </div>
        <div class="modal-foot"><button type="button" class="btn ghost" data-insert-action="cancel" ${busy ? 'disabled' : ''}>取消</button><button type="button" class="btn primary" data-insert-action="confirm" ${busy ? 'disabled' : ''}>${busy ? '<span class="spinner sm"></span> 正在插入…' : `${icon('plus')} 插入到章节文末`}</button></div>`;
    };
    const paint = () => { if (el) el.innerHTML = html(); };
    openModal({
      className: 'modal-md modal-art-insert', ariaLabel: '插入图片到章节', html: html(),
      onMount(node) {
        el = node;
        node.addEventListener('change', (ev) => { if (ev.target.id === 'artInsertChapter') selected = ev.target.value; });
        node.addEventListener('click', async (ev) => {
          const b = ev.target.closest('[data-insert-action]'); if (!b || b.disabled) return;
          if (b.dataset.insertAction === 'cancel') { if (!busy) closeModal(); return; }
          if (b.dataset.insertAction === 'confirm') {
            if (busy) return; if (!selected) { err = '请选择目标章节'; paint(); return; }
            busy = true; err = ''; paint();
            try {
              const r = await api.post(`/projects/${encodeURIComponent(st.projectId)}/images/${encodeURIComponent(img.id)}/insert`, { chapterId: selected });
              busy = false; closeModal();
              if (!isActive()) return;
              await refreshChapters(); render();
              const ch = chapters.find((c) => c.id === selected);
              toast(`已插入到「第 ${(Number(ch?.index) || 0) + 1} 章 ${ch?.title || ''}」文末并生成新版本；可到创作台章节编辑中微调`, 'success', { timeoutMs: 5200 });
              document.dispatchEvent(new CustomEvent('works:changed'));
            } catch (e) { busy = false; err = errorText(e); paint(); toast(err, 'error'); }
          }
        });
      },
      onClose() { el = null; },
    });
  }

  // ------------------------------------------------------------------ 事件委托
  const onClick = async (ev) => {
    const btn = ev.target.closest('[data-art-action]');
    if (!btn || btn.disabled) return;
    const action = btn.dataset.artAction;
    if (action === 'reload') { loadInitial(); return; }
    if (action === 'reload-project') { selectProject(st.projectId); return; }
    if (action === 'set-mode') {
      const mode = btn.dataset.value === 'freeform' ? 'freeform' : 'character';
      if (st.mode === mode) return;
      st.mode = mode; st.scene = ''; st.hint = ''; st.chapterIds = []; st.chapterPickerOpen = false; st.chapterSearch = ''; st.sceneError = ''; st.sceneErrorCode = ''; st.genError = ''; st.genErrorCode = '';
      render(); return;
    }
    if (action === 'toggle-drawer' || action === 'close-drawer') {
      const wantOpen = action === 'toggle-drawer' ? !st.drawerOpen : false;
      if (st.drawerOpen === wantOpen) return;
      st.drawerOpen = wantOpen;
      render();
      setTimeout(() => {
        if (!isActive()) return;
        const target = wantOpen ? container.querySelector('#artDrawerPanel .app-drawer-close') : container.querySelector('.art-drawer-toggle');
        try { target?.focus(); } catch { /* ignore */ }
      }, 0);
      return;
    }
    if (action === 'toggle-chapter-picker') {
      st.chapterPickerOpen = !st.chapterPickerOpen;
      render();
      setTimeout(() => {
        if (!isActive()) return;
        const target = st.chapterPickerOpen ? container.querySelector('#artChapterSearch') : container.querySelector('[data-art-action="toggle-chapter-picker"]');
        try { target?.focus(); } catch { /* ignore */ }
      }, 0);
      return;
    }
    if (action === 'remove-ref-chapter') {
      const id = btn.dataset.id;
      st.chapterIds = st.chapterIds.filter((x) => x !== id);
      syncRefPickerDom();
      const sum = container.querySelector('.art-summary-items'); if (sum) sum.innerHTML = configSummaryHtml();
      return;
    }
    if (action === 'pick-character') { st.selectedCharId = btn.dataset.id; st.sceneError = ''; st.sceneErrorCode = ''; st.genError = ''; st.genErrorCode = ''; render(); return; }
    if (action === 'extract-characters') {
      if (st.extractBusy) return; st.extractBusy = true; render();
      try {
        const r = await api.post(`/projects/${encodeURIComponent(st.projectId)}/characters/extract`, {});
        if (!isActive()) return;
        st.extractBusy = false;
        await refreshCharacters();
        if (!st.characters.some((c) => c.id === st.selectedCharId)) st.selectedCharId = st.characters[0]?.id || null;
        render();
        toast(`人物已提取：新增 ${asArray(r.added).length} 人，更新 ${asArray(r.updated).length} 人`, 'success');
      } catch (err) { if (!isActive()) return; st.extractBusy = false; render(); toast(errorText(err), 'error'); }
      return;
    }
    if (action === 'gen-scene') { await genScene(); return; }
    if (action === 'pick-style') {
      const p = st.presetMap.get(btn.dataset.id); if (!p) return;
      if (st.stylePresetId === p.id) return;
      st.stylePresetId = p.id; st.stylePrompt = p.prompt; render(); return;
    }
    if (action === 'save-default-style') { await saveDefaultStyle(); return; }
    if (action === 'clear-default-style') { await clearDefaultStyle(); return; }
    if (action === 'set-aspect') { st.aspect = btn.dataset.value; render(); return; }
    if (action === 'generate') { await generate(); return; }
    if (action === 'zoom-image') { openLightbox(btn.dataset.id || st.resultId); return; }
    if (action === 'save-result') { await saveResult(); return; }
    if (action === 'redraw') { const rec = st.images.find((x) => x.id === st.resultId); if (rec) await redrawRecord(rec); return; }
    if (action === 'copy-scene') {
      const img = st.images.find((x) => x.id === st.resultId);
      const text = st.resultEdit.sceneDescription || img?.sceneDescription || '';
      if (!text.trim()) { toast('还没有可复制的画面情节描述', 'warn'); return; }
      copyWithToast(text, '画面情节描述已复制'); return;
    }
    if (action === 'download-image') { const rec = st.images.find((x) => x.id === (btn.dataset.id || st.resultId)); if (rec) await downloadRecord(rec); return; }
    if (action === 'delete-image') { await deleteRecord(btn.dataset.id || st.resultId); return; }
    if (action === 'open-image') { if (btn.dataset.id) openImageDetail(btn.dataset.id); return; }
    if (action === 'open-insert') { await openInsertModal(btn.dataset.id || st.resultId); return; }
    if (action === 'filter-gallery') { st.galleryFilter = btn.dataset.value || 'all'; render(); return; }
    if (action === 'upload-trigger') { container.querySelector('#artUpload')?.click(); return; }
  };

  const onInput = (ev) => {
    const t = ev.target;
    if (t.id === 'artImageOverride') { st.imageOverride = t.value; return; }
    if (t.id === 'artScene') { st.scene = t.value; const c = container.querySelector('#artSceneCount'); if (c) c.textContent = `${st.scene.length}/1200`; syncGenerateBtn(); return; }
    if (t.id === 'artHint') { st.hint = t.value; return; }
    if (t.id === 'artStylePrompt') {
      st.stylePrompt = t.value;
      const defBtn = container.querySelector('[data-art-action="save-default-style"]');
      if (defBtn) defBtn.disabled = Boolean(st.defaultBusy || !(st.stylePresetId || st.stylePrompt.trim()));
      return;
    }
    if (t.id === 'artChapterSearch') { st.chapterSearch = t.value; const list = container.querySelector('#artRefList'); if (list) list.innerHTML = chapterPickerListHtml(); return; }
    if (t.id === 'artResCaption') { st.resultEdit.caption = t.value; return; }
    if (t.id === 'artResScene') { st.resultEdit.sceneDescription = t.value; return; }
  };

  const onChange = async (ev) => {
    const t = ev.target;
    if (t.id === 'artProject') { if (t.value) await selectProject(t.value); return; }
    if (t.matches?.('input[data-art-ref-chapter]')) {
      const id = t.value;
      if (!id) return;
      const set = new Set(st.chapterIds);
      if (t.checked) {
        if (set.size >= MAX_REF_CHAPTERS && !set.has(id)) { t.checked = false; toast(`参考章节最多选择 ${MAX_REF_CHAPTERS} 章`, 'warn'); return; }
        set.add(id);
      } else set.delete(id);
      // 始终按章号顺序保存
      st.chapterIds = orderedChapters().filter((c) => set.has(c.id)).map((c) => c.id);
      syncRefPickerDom();
      const sum = container.querySelector('.art-summary-items'); if (sum) sum.innerHTML = configSummaryHtml();
      return;
    }
    if (t.id === 'artUpload') {
      const file = t.files?.[0]; t.value = '';
      if (file) await uploadLocal(file);
      return;
    }
  };

  const onKeydown = (ev) => {
    if (ev.key === 'Escape' && st.drawerOpen) { ev.preventDefault(); st.drawerOpen = false; render(); setTimeout(() => { if (isActive()) container.querySelector('.art-drawer-toggle')?.focus(); }, 0); return; }
    if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 's' && ev.target.id === 'artResScene') { ev.preventDefault(); saveResult(); }
  };

  container.addEventListener('click', onClick);
  container.addEventListener('input', onInput);
  container.addEventListener('change', onChange);
  container.addEventListener('keydown', onKeydown);
  ctx.onCleanup(() => {
    dead = true;
    container.removeEventListener('click', onClick);
    container.removeEventListener('input', onInput);
    container.removeEventListener('change', onChange);
    container.removeEventListener('keydown', onKeydown);
  });

  await loadInitial();
}
