/**
 * 知鱼 DeepFin · 新建作品弹窗（真实 POST /api/v1/projects）
 * - 口味档案多选：我的口味（全局画像）+ 已分析单书档案，可逐项设权重（0.1~5）；
 * - 写作模式：原创参照 / 同人续写·改写（同人必须选来源原书）；创作节奏：人机协作 / 全自动连写；
 * - 每章字数默认 2500 可调（300~8000）；计划章数 / 视角 / 尺度放在「更多设置」；
 * - 校验与错误内联提示；创建成功后进入 #/work/<id>（带「作品已创建」标记）。
 */
import * as api from './api.js';
import { openModal, closeModal, icon, esc, toast, errorText, emit, $$ } from './ui.js';
import { navigate } from './router.js';
import * as store from './store.js';

function splitTags(text) {
  return [...new Set(String(text || '').split(/[,，、;；\n]+/).map((s) => s.trim()).filter(Boolean))];
}

/**
 * 打开新建作品弹窗。
 * @param {{presetProfileIds?: string[]}} [opts] 传入 ['<bookId>'] 时预选该单书口味（来自「按这个口味开始写」）
 */
export async function openWorkModal({ presetProfileIds = [] } = {}) {
  let modalEl = null;
  let loading = true;
  let loadError = '';
  let submitting = false;
  let error = '';
  let options = [];
  let books = [];
  let globalView = null;
  let preset = [...presetProfileIds];
  if (preset.length === 0) {
    try {
      const cachedGlobal = store.getCached('globalTaste');
      if (cachedGlobal?.global?.generatedAt) { globalView = cachedGlobal; preset = ['global']; }
    } catch { /* ignore */ }
  }
  let draft = {
    title: '', inspiration: '', genre: '', tags: '', mode: 'original', rhythm: 'collab',
    profileIds: [...preset], weights: {}, fanficSourceBookId: '', chapterLength: 2500, plannedChapters: 12,
    perspective: '第三人称限知', rating: '全年龄',
  };

  const buildOptions = () => {
    const list = [];
    if (globalView?.global?.generatedAt) {
      list.push({ id: 'global', label: '我的口味 · 全局画像', sub: globalView.global.sample ? '示例' : (globalView.global.summary || ''), sample: Boolean(globalView.global.sample) });
    }
    for (const b of store.analyzedBooks(books)) {
      list.push({ id: b.id, label: `《${b.title}》`, sub: b.sample ? '示例档案' : `${b.chapterCount || 0} 章 · 单书档案`, sample: Boolean(b.sample) });
    }
    return list;
  };

  const normalizeDraft = () => {
    const validIds = new Set(options.map((o) => o.id));
    draft.profileIds = [...new Set(draft.profileIds.filter((id) => validIds.has(id)))].slice(0, 6);
    for (const id of draft.profileIds) if (draft.weights[id] === undefined) draft.weights[id] = 1;
    if (draft.profileIds.length === 0) {
      if (options.some((o) => o.id === 'global')) draft.profileIds = ['global'];
      else if (options[0]) draft.profileIds = [options[0].id];
    }
    if (draft.mode === 'fanfic' && !draft.fanficSourceBookId) {
      const presetBook = preset.find((id) => id !== 'global' && books.some((b) => b.id === id));
      draft.fanficSourceBookId = presetBook || books[0]?.id || '';
    }
  };

  const loadData = async () => {
    loading = true; loadError = '';
    try {
      const [bookList, globalData] = await Promise.all([store.loadBooks(true), store.loadGlobalTaste(true)]);
      books = bookList;
      globalView = globalData;
      options = buildOptions();
      normalizeDraft();
    } catch (err) {
      loadError = errorText(err);
    }
    loading = false;
  };

  const emptyHtml = () => {
    const note = books.length === 0
      ? '先到「参考书库」导入一本喜欢的小说并完成口味分析；或者载入示例数据（不调用模型）快速体验。'
      : '参考书库里已有书，但还没有完成分析的档案。打开一本书点击「开始分析」，或载入示例数据。';
    return `<div class="modal-head"><div><h2 class="modal-title">新建作品</h2><p class="modal-sub">先准备一份口味档案，再开始写故事。</p></div><button type="button" class="icon-btn" data-wm-action="cancel" aria-label="关闭">${icon('x')}</button></div>
      <div class="modal-body"><div class="card"><div class="empty"><div class="empty-ic">${icon('book-open')}</div><h3>还没有可用的口味档案</h3><p>${esc(note)}</p><div class="row wrap justify-center"><button type="button" class="btn primary" data-wm-action="go-library">${icon('book-open')} 去参考书库</button><button type="button" class="btn secondary" data-wm-action="seed-demo">${icon('sparkles')} 载入示例数据</button></div></div></div></div>
      <div class="modal-foot"><button type="button" class="btn ghost" data-wm-action="cancel">关闭</button></div>`;
  };

  const html = () => {
    if (loading) return '<div class="modal-loading"><span class="spinner"></span> 正在读取口味档案与参考书…</div>';
    if (loadError) return `
      <div class="modal-head"><div><h2 class="modal-title">新建作品</h2></div><button type="button" class="icon-btn" data-wm-action="cancel" aria-label="关闭">${icon('x')}</button></div>
      <div class="modal-body"><div class="import-error" role="alert">${icon('info')}<div><b>加载失败</b><div>${esc(loadError)}</div></div></div></div>
      <div class="modal-foot"><button type="button" class="btn ghost" data-wm-action="cancel">关闭</button><button type="button" class="btn primary" data-wm-action="reload">${icon('refresh')} 重试</button></div>`;
    if (options.length === 0) return emptyHtml();
    const selected = new Set(draft.profileIds);
    const lengths = [1500, 2000, 2500, 3000, 4000];
    const tasteChips = options.map((o) => `<button type="button" class="pick-chip ${selected.has(o.id) ? 'selected' : ''}" data-wm-action="taste" data-id="${esc(o.id)}" aria-pressed="${selected.has(o.id)}">${selected.has(o.id) ? icon('check') : icon('plus')} ${esc(o.label)}${o.sample ? ' <span class="chip-mini">示例</span>' : ''}</button>`).join('');
    const weights = draft.profileIds.map((id) => {
      const o = options.find((x) => x.id === id);
      if (!o) return '';
      const raw = draft.weights[id] ?? 1;
      return `<label class="wm-weight-row"><span class="grow"><b>${esc(o.label)}</b>${o.sub ? `<span class="muted small"> · ${esc(o.sub)}</span>` : ''}</span><span class="wm-weight-box"><input class="input wm-weight" type="number" min="0.1" max="5" step="0.1" inputmode="decimal" value="${esc(raw)}" data-wm-field="weight" data-id="${esc(id)}" aria-label="${esc(o.label)} 的权重（0.1~5）" ${draft.profileIds.length === 1 ? 'disabled title="只选了一个档案时权重不起作用"' : ''}><span class="muted small">权重 0.1~5</span></span></label>`;
    }).join('');
    const sourceBooks = books.map((b) => `<option value="${esc(b.id)}" ${b.id === draft.fanficSourceBookId ? 'selected' : ''}>《${esc(b.title)}》${b.sample ? '（示例）' : ''}${b.author ? ` · ${esc(b.author)}` : ''}</option>`).join('');
    const fanficField = draft.mode === 'fanfic'
      ? `<div class="field wm-source-field"><label class="f-label" for="wmSource">同人来源原书 <span class="opt">必填</span></label>${books.length ? `<select id="wmSource" class="input" data-wm-field="fanficSourceBookId">${sourceBooks}</select><div class="modal-note">原书正文片段与原书口味档案会在写作时作为素材；请确保你拥有相应授权。</div>` : `<div class="import-error" role="alert">${icon('info')}<div>参考书库为空，无法选择同人来源书。<a href="#/library" data-wm-action="go-library">先去导入原书</a>，或改用「原创参照」。</div></div>`}</div>`
      : '';
    return `
      <div class="modal-head"><div><h2 class="modal-title">新建作品</h2><p class="modal-sub">先定下名字、口味与写法；进入创作台后都可以随时调整。参考书和作品分开收录。</p></div><button type="button" class="icon-btn" data-wm-action="cancel" aria-label="关闭" ${submitting ? 'disabled' : ''}>${icon('x')}</button></div>
      <div class="modal-body">
        ${error ? `<div class="import-error" role="alert" id="wmError">${icon('info')}<div><b>无法创建作品</b><div>${esc(error)}</div></div></div>` : ''}
        <div class="form-row">
          <div class="field"><label class="f-label" for="wmTitle">作品名 <span class="opt">必填 · 最多 80 字</span></label><input id="wmTitle" class="input" value="${esc(draft.title)}" data-wm-field="title" placeholder="例如：雾港来信" maxlength="80" autocomplete="off"></div>
          <div class="field"><label class="f-label" for="wmLen">每章字数 <span class="opt">300~8000 字</span></label>
            <div class="wm-len-row">
              <input id="wmLen" class="input wm-len-input" type="number" min="300" max="8000" step="100" value="${esc(draft.chapterLength)}" data-wm-field="chapterLength" aria-label="每章字数">
              <div class="seg accent wm-len-seg" role="group" aria-label="常用每章字数">${lengths.map((n) => `<button type="button" class="${Number(draft.chapterLength) === n ? 'active' : ''}" data-wm-action="length" data-value="${n}" aria-pressed="${Number(draft.chapterLength) === n}">${n}</button>`).join('')}</div>
            </div>
          </div>
        </div>
        <div class="field"><label class="f-label" for="wmInsp">一句话灵感 / 简介 <span class="opt">必填 · 最多 500 字</span></label><textarea id="wmInsp" class="input" rows="2" data-wm-field="inspiration" placeholder="例如：一封寄不到的信，让两个多年未见的人在雾港重逢。" maxlength="500">${esc(draft.inspiration)}</textarea></div>
        <div class="form-row">
          <div class="field"><label class="f-label" for="wmGenre">题材 <span class="opt">选填 · 最多 40 字</span></label><input id="wmGenre" class="input" value="${esc(draft.genre)}" data-wm-field="genre" placeholder="例如：悬疑 / 情感" maxlength="40" autocomplete="off"></div>
          <div class="field"><label class="f-label" for="wmTags">标签 <span class="opt">选填 · 逗号分隔，最多 10 个</span></label><input id="wmTags" class="input" value="${esc(draft.tags)}" data-wm-field="tags" placeholder="例如：港口, 旧物, 克制" autocomplete="off"></div>
        </div>
        <div class="field">
          <label class="f-label">口味档案 <span class="opt">可多选（1~6 项）· 已选 ${draft.profileIds.length} 项</span></label>
          <div class="taste-pick">${tasteChips}</div>
          ${weights ? `<div class="wm-weights"><div class="wm-weights-title">${icon('sliders')} 档案权重 <span class="muted small">权重越高，写作时参考越多（默认 1；只选一个档案时无需设置）</span></div>${weights}</div>` : '<div class="modal-note">至少选择一个口味档案。AI 会同时参考选中的档案；「我的口味」会带上你在全局画像里的整体偏好。</div>'}
        </div>
        <div class="field"><label class="f-label">写作模式 <span class="opt">二选一</span></label>
          <div class="choice-grid">
            <button type="button" class="choice-card ${draft.mode === 'original' ? 'selected' : ''}" data-wm-action="mode" data-value="original" aria-pressed="${draft.mode === 'original'}"><span class="choice-title">原创参照</span><span class="choice-desc">借参考书的文风与情节描写方式，写一个全新的故事（不沿用原书人物与世界观）。</span></button>
            <button type="button" class="choice-card ${draft.mode === 'fanfic' ? 'selected' : ''}" data-wm-action="mode" data-value="fanfic" aria-pressed="${draft.mode === 'fanfic'}"><span class="choice-title">同人续写 · 改写</span><span class="choice-desc">沿用原书人物设定与世界观，续写或改写故事；必须指定来源原书。</span></button>
          </div>
          ${fanficField}
        </div>
        <div class="field"><label class="f-label">创作节奏 <span class="opt">二选一</span></label>
          <div class="choice-grid">
            <button type="button" class="choice-card ${draft.rhythm === 'collab' ? 'selected' : ''}" data-wm-action="rhythm" data-value="collab" aria-pressed="${draft.rhythm === 'collab'}"><span class="choice-title">人机协作</span><span class="choice-desc">AI 先给大纲与草稿，等你确认或下达修改指令再往下写；确认大纲后才开始逐章写作。</span></button>
            <button type="button" class="choice-card ${draft.rhythm === 'auto' ? 'selected' : ''}" data-wm-action="rhythm" data-value="auto" aria-pressed="${draft.rhythm === 'auto'}"><span class="choice-title">全自动连写</span><span class="choice-desc">AI 按大纲连续写作并自动维护故事圣经与自检，你只在关键处把关，可随时暂停/取消。</span></button>
          </div>
        </div>
        <details class="wm-adv">
          <summary>${icon('sliders')} 更多设置（计划章数 / 视角 / 尺度）</summary>
          <div class="form-row wm-adv-row">
            <div class="field"><label class="f-label" for="wmPlanned">计划章数 <span class="opt">1~100</span></label><input id="wmPlanned" class="input" type="number" min="1" max="100" step="1" value="${esc(draft.plannedChapters)}" data-wm-field="plannedChapters"></div>
            <div class="field"><label class="f-label" for="wmPerspective">叙事视角 <span class="opt">最多 60 字</span></label><input id="wmPerspective" class="input" value="${esc(draft.perspective)}" data-wm-field="perspective" maxlength="60" placeholder="第三人称限知" autocomplete="off"></div>
            <div class="field"><label class="f-label" for="wmRating">尺度 <span class="opt">最多 30 字</span></label><input id="wmRating" class="input" value="${esc(draft.rating)}" data-wm-field="rating" maxlength="30" placeholder="全年龄" autocomplete="off"></div>
          </div>
        </details>
      </div>
      <div class="modal-foot"><button type="button" class="btn ghost" data-wm-action="cancel" ${submitting ? 'disabled' : ''}>取消</button><button type="button" class="btn primary" data-wm-action="submit" ${submitting ? 'disabled' : ''}>${submitting ? '<span class="spinner sm"></span> 正在创建…' : `${icon('arrow-right')} 开始创作`}</button></div>`;
  };

  const paint = () => { if (modalEl) modalEl.innerHTML = html(); };
  const showError = (msg, focusSel) => {
    error = msg;
    paint();
    const errEl = modalEl?.querySelector('#wmError');
    if (errEl) errEl.scrollIntoView({ block: 'nearest' });
    (focusSel ? modalEl?.querySelector(focusSel) : null)?.focus?.();
  };

  const validateAndBuild = () => {
    const title = draft.title.trim();
    const inspiration = draft.inspiration.trim();
    if (!title) return { field: '#wmTitle', msg: '请填写作品名。' };
    if (title.length > 80) return { field: '#wmTitle', msg: '作品名不能超过 80 字。' };
    if (!inspiration) return { field: '#wmInsp', msg: '请填写一句话灵感或简介（必填，会用于生成大纲）。' };
    if (inspiration.length > 500) return { field: '#wmInsp', msg: '一句话灵感不能超过 500 字。' };
    const genre = draft.genre.trim();
    if (genre.length > 40) return { field: '#wmGenre', msg: '题材不能超过 40 字。' };
    const tags = splitTags(draft.tags);
    if (tags.length > 10) return { field: '#wmTags', msg: '标签最多 10 个（用逗号分隔）。' };
    if (tags.some((t) => t.length > 20)) return { field: '#wmTags', msg: '每个标签不能超过 20 字。' };
    if (draft.profileIds.length === 0) return { msg: '至少选择一个口味档案。' };
    const weights = {};
    for (const id of draft.profileIds) {
      const raw = draft.weights[id];
      const w = raw === '' || raw === undefined || raw === null ? 1 : Number(raw);
      if (!Number.isFinite(w) || w < 0.1 || w > 5) return { msg: '口味档案权重必须是 0.1~5 的数字（或留空使用默认 1）。' };
      weights[id] = Math.round(w * 100) / 100;
    }
    if (draft.mode === 'fanfic') {
      if (!draft.fanficSourceBookId) return { field: '#wmSource', msg: '同人续写·改写模式必须选择来源原书；若参考书库为空，请先导入原书或改用原创参照。' };
      if (!books.some((b) => b.id === draft.fanficSourceBookId)) return { field: '#wmSource', msg: '所选来源原书已不存在，请重新选择。' };
    }
    const chapterLength = Number(draft.chapterLength);
    if (!Number.isInteger(chapterLength) || chapterLength < 300 || chapterLength > 8000) return { field: '#wmLen', msg: '每章字数必须是 300~8000 的整数。' };
    const plannedChapters = Number(draft.plannedChapters);
    if (!Number.isInteger(plannedChapters) || plannedChapters < 1 || plannedChapters > 100) return { field: '#wmPlanned', msg: '计划章数必须是 1~100 的整数。' };
    const perspective = draft.perspective.trim() || '第三人称限知';
    if (perspective.length > 60) return { field: '#wmPerspective', msg: '叙事视角不能超过 60 字。' };
    const rating = draft.rating.trim() || '全年龄';
    if (rating.length > 30) return { field: '#wmRating', msg: '尺度不能超过 30 字。' };
    return {
      payload: {
        title, inspiration, genre, tags, writingMode: draft.mode, pacing: draft.rhythm,
        profileIds: [...draft.profileIds], profileWeights: weights,
        ...(draft.mode === 'fanfic' ? { fanficSourceBookId: draft.fanficSourceBookId } : {}),
        chapterLength, plannedChapters, perspective, rating,
      },
    };
  };

  const submit = async () => {
    if (submitting || loading) return;
    error = '';
    const res = validateAndBuild();
    if (res.msg) { showError(res.msg, res.field); toast(res.msg, 'warn'); return; }
    submitting = true; paint();
    try {
      const data = await api.post('/projects', res.payload);
      const project = data?.project;
      submitting = false;
      store.invalidate('works');
      try { sessionStorage.setItem('deepfin.justCreated', project.id); } catch { /* ignore */ }
      emit('works:changed');
      closeModal();
      toast(`作品《${project.title}》已创建`, 'success');
      navigate(`/work/${encodeURIComponent(project.id)}`);
    } catch (err) {
      submitting = false;
      showError(errorText(err));
    }
  };

  openModal({
    className: 'modal-wide modal-work',
    ariaLabel: '新建作品',
    html: html(),
    onMount(el) {
      modalEl = el;
      el.addEventListener('click', async (ev) => {
        const btn = ev.target.closest('[data-wm-action]');
        if (!btn) return;
        const action = btn.dataset.wmAction;
        if (action === 'cancel') { if (!submitting) closeModal(); }
        else if (action === 'reload') { loading = true; paint(); await loadData(); paint(); }
        else if (action === 'submit') { await submit(); }
        else if (action === 'taste') {
          if (submitting) return;
          const id = btn.dataset.id;
          const idx = draft.profileIds.indexOf(id);
          if (idx >= 0) {
            if (draft.profileIds.length <= 1) { toast('至少保留一个口味档案。', 'warn'); return; }
            draft.profileIds.splice(idx, 1);
          } else {
            if (draft.profileIds.length >= 6) { toast('最多选择 6 个口味档案。', 'warn'); return; }
            draft.profileIds.push(id);
            if (draft.weights[id] === undefined) draft.weights[id] = 1;
          }
          error = ''; paint();
        } else if (action === 'mode') {
          draft.mode = btn.dataset.value;
          if (draft.mode === 'fanfic' && !draft.fanficSourceBookId) draft.fanficSourceBookId = books[0]?.id || '';
          error = ''; paint();
        } else if (action === 'rhythm') { draft.rhythm = btn.dataset.value; paint(); }
        else if (action === 'length') { draft.chapterLength = Number(btn.dataset.value); paint(); }
        else if (action === 'go-library') { if (!submitting) { closeModal(); navigate('/library'); } }
        else if (action === 'seed-demo') {
          btn.disabled = true;
          try {
            await api.post('/demo/seed', {});
            store.invalidate('books', 'globalTaste');
            emit('books:changed');
            await loadData(); paint();
            toast('已载入示例数据', 'success');
          } catch (err) { showError(errorText(err)); }
        }
      });
      el.addEventListener('input', (ev) => {
        const t = ev.target.closest('[data-wm-field]');
        if (!t) return;
        const field = t.dataset.wmField;
        if (field === 'weight') draft.weights[t.dataset.id] = t.value;
        else draft[field] = t.value;
        if (field === 'chapterLength') {
          $$('.wm-len-seg button', el).forEach((b) => { const on = Number(b.dataset.value) === Number(t.value); b.classList.toggle('active', on); b.setAttribute('aria-pressed', String(on)); });
        }
      });
      el.addEventListener('change', (ev) => {
        const t = ev.target.closest('select[data-wm-field]');
        if (t) draft[t.dataset.wmField] = t.value;
      });
      el.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) { ev.preventDefault(); submit(); }
      });
      loadData().then(paint);
    },
    onClose() { modalEl = null; },
  });
}
