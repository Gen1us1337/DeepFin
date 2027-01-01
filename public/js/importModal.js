/**
 * 知鱼 DeepFin · 导入参考书弹窗
 * 真实上传（multipart 字段 file）到 POST /api/v1/books/import，支持 TXT / EPUB（拖拽 + 选择文件）。
 * 选择 .pdf / .docx 时提示需在插件市场安装对应插件，并可一键跳到 #/plugins；上传后展示解析结果或错误。
 * 「载入示例数据」调用 POST /api/v1/demo/seed（标注示例，不调用模型）。
 *
 * v0.4.1：弹窗内嵌「口味问卷（选填）」区（复用 public/js/questionnaire.js 的渲染/收集/校验/同步逻辑）：
 *  - 打开弹窗时并行 GET /taste/questionnaire 取题目与已保存答案（失败不阻塞导入，可重试）；
 *  - idle（选文件）与 done（导入成功）两个状态的 body 都渲染同一个折叠区（默认折叠；展开后原地 10 题，弹窗 body 自身滚动）；
 *  - 「完成并保存」：PATCH 评分/说明；仅当本次改动过问卷且答案非空 → POST /taste/questionnaire；
 *    若把原本已保存答案全部清空 → DELETE /taste/questionnaire；未改动问卷不发问卷请求；
 *  - 两者都成功才关闭弹窗并 toast（保存了问卷：「已保存评分、说明和口味问卷」；否则「已保存评分与说明」）；
 *    部分失败保留弹窗、显示错误并可重试（成功的一侧不会重复请求）；「跳过」不写评分/说明/问卷；「再次导入」重置问卷区。
 */
import * as api from './api.js';
import { openModal, closeModal, icon, esc, toast, errorText, emit, isModelConfigError } from './ui.js';
import { navigate } from './router.js';
import {
  questionnaireItemsHtml, normalizeAnswers, collectAnswers, validateAnswers,
  applyQuestionnaireInput, applyQuestionnaireChange, syncQuestionnaireDom,
  loadQuestionnaireDraft, saveQuestionnaireDraft, clearQuestionnaireDraft,
} from './questionnaire.js';

const ACCEPT_EXT = ['txt', 'epub', 'pdf', 'docx'];

function extOf(name) {
  const m = /\.([A-Za-z0-9]+)$/.exec(String(name || ''));
  return m ? m[1].toLowerCase() : '';
}

/**
 * 打开导入弹窗。
 * @param {{onDone?: (book:object)=>void}} [opts]
 */
export function openImportModal({ onDone } = {}) {
  const newQState = () => ({
    loaded: false, loading: false, error: '', questions: [], saved: {}, answers: {}, open: false,
    answeredBefore: false, touched: false, submitting: false, status: '',
  });
  let state = {
    kind: 'idle', fileName: '', busy: false, error: '', needPlugin: null, result: null, demoBusy: false,
    rating: 0, note: '', savingRating: false, q: newQState(),
  };
  let modalEl = null;

  /** 问卷区（折叠头 + 展开容器）；idle 与 done 状态共用同一份 HTML 与 state.q。 */
  const qSectionHtml = () => {
    const q = state.q;
    const hasSaved = Object.keys(q.saved || {}).length > 0;
    const busy = Boolean(state.savingRating || q.submitting);
    let inner = '';
    if (q.loading) {
      inner = `<div class="import-q-msg tiny muted"><span class="spinner sm"></span> 正在读取问卷题目…</div>`;
    } else if (q.error) {
      inner = `<div class="import-q-msg"><div class="import-error" role="alert">${icon('info')}<div><b>问卷加载失败</b><div>${esc(q.error)}（不影响导入）</div></div></div><button type="button" class="btn secondary sm" data-import-action="q-retry">${icon('refresh')} 重试</button></div>`;
    } else if (!q.loaded || q.questions.length === 0) {
      inner = `<div class="import-q-msg tiny muted">${q.loaded ? '当前没有可用的问卷题目。' : '正在准备问卷…'}</div>`;
    } else if (q.open) {
      inner = `<div class="import-q-body" id="importQBody" data-import-q-body>${questionnaireItemsHtml(q.questions, q.answers)}</div>
        <div class="import-q-msg tiny muted">${hasSaved ? '已填写，可修改（已保存的答案已预填）。' : '可跳过任何题目；答案草稿自动保存在本机浏览器。'}问卷会生成/更新「我的口味」临时画像（未配置模型时服务端使用本地模板兜底）。${q.status ? ` <b class="import-q-status" data-import-q-status>${esc(q.status)}</b>` : ''}</div>`;
    }
    return `<section class="import-q" data-import-q data-import-q-open="${q.open ? '1' : '0'}">
      <div class="import-q-head">
        <div class="grow">
          <div class="import-q-title">${icon('sparkles')} 口味问卷（选填）${hasSaved ? ' <span class="tag accent">已填写，可修改</span>' : ''}</div>
          <div class="tiny muted">10 题约 2 分钟，可跳过；会随「完成并保存」一起保存，用来生成临时口味画像（之后导入并分析书籍会自动校准）。</div>
        </div>
        ${(q.loaded && !q.error && q.questions.length) ? `<button type="button" class="btn secondary sm" data-import-action="q-toggle" aria-expanded="${q.open}" aria-controls="importQBody" ${busy ? 'disabled' : ''}>${icon(q.open ? 'chevron-up' : 'list')} ${q.open ? '收起问卷' : (hasSaved ? '修改问卷答案' : '填写口味问卷')}</button>` : ''}
      </div>
      ${(q.open || q.loading || q.error) ? `<div class="import-q-panel">${inner}</div>` : ''}
    </section>`;
  };

  const bodyHtml = () => {
    if (state.kind === 'done' && state.result) {
      const b = state.result;
      const saving = Boolean(state.savingRating || state.q.submitting);
      return `
        <div class="import-result">
          <div class="import-result-ic">${icon('check')}</div>
          <h3 class="import-result-title">导入成功</h3>
          <p class="import-result-sub">文件只在本机解析，已存进参考书库。</p>
          <div class="import-meta">
            ${b.sample ? '<span class="tag accent">示例数据</span>' : ''}
            <span class="tag ok">${icon('check')} 已就绪</span>
            <span class="tag">${b.chapterCount ?? '—'} 章</span>
            <span class="tag">${esc(b.charCount ? `${Number(b.charCount).toLocaleString('zh-CN')} 字` : '字数待统计')}</span>
          </div>
          <div class="import-book-title">${esc(b.title || '未命名')}</div>
          <div class="import-book-author">${esc(b.author || '佚名')}</div>
          <div class="import-note">${b.sample ? '示例数据用于演示，不调用模型；分析真实书籍时会重新生成「我的口味」。' : '下一步：打开这本书，点击「开始分析」生成口味档案与报告。'}</div>
          ${state.error ? `<div class="import-error" role="alert">${icon('info')}<div><b>保存失败</b><div>${esc(state.error)}</div></div></div>` : ''}
          <div class="import-rating" data-import-rating>
            <div class="f-label">给这本书打个分 <span class="opt">1–5 星，可跳过</span></div>
            <div class="rating-stars" role="group" aria-label="给这本书打分">
              ${[1, 2, 3, 4, 5].map((n) => `<button type="button" class="star-btn ${state.rating >= n ? 'on' : ''}" data-import-star="${n}" aria-label="${n} 星" aria-pressed="${state.rating === n}" title="${n} 星">${state.rating >= n ? '★' : '☆'}</button>`).join('')}
              <button type="button" class="link-btn tiny" data-import-star="0">清除</button>
              <span class="tiny muted">${state.rating ? `已选 ${state.rating}/5 星` : '未评分（中性）'}</span>
            </div>
            <label class="f-label" for="importNote">我的说明 <span class="opt">为什么喜欢 / 不喜欢，可留空 · 最多 1000 字</span></label>
            <textarea id="importNote" class="input" rows="3" maxlength="1000" data-import-note placeholder="例如：喜欢它的克制留白，但不太喜欢结局的仓促。">${esc(state.note || '')}</textarea>
            <div class="modal-note">「完成并保存」会写入评分与说明并合成为本书补充说明；「跳过」不写入。之后也可在书页头部修改。评分会用于「我的口味」全局加权：4–5 星代表喜欢的口味，1–2 星主要作为雷点/反例来源。</div>
          </div>
          <div data-import-q-slot>${qSectionHtml()}</div>
          <div class="row wrap import-result-actions">
            <button type="button" class="btn primary" data-import-action="save-rating" ${saving ? 'disabled' : ''}>${state.savingRating ? `<span class="spinner sm"></span> ${state.q.submitting ? '正在生成临时口味画像…' : '保存中…'}` : `${icon('check')} 完成并保存`}</button>
            <button type="button" class="btn ghost" data-import-action="finish" ${saving ? 'disabled' : ''}>跳过</button>
            <button type="button" class="btn secondary" data-import-action="open-book">${icon('book-open')} 查看书籍</button>
            <button type="button" class="btn ghost" data-import-action="again" ${saving ? 'disabled' : ''}>${icon('plus')} 继续导入</button>
          </div>
        </div>`;
    }
    if (state.kind === 'needPlugin') {
      return `
        <div class="import-result import-need-plugin">
          <div class="import-result-ic warn">${icon('file')}</div>
          <h3 class="import-result-title">${esc(state.needPlugin.formatName || '该格式')} 需要插件支持</h3>
          <p class="import-result-sub">${esc(state.needPlugin.message || '请先在插件市场安装对应解析插件，再导入此文件。')}</p>
          <div class="import-file-name">${icon('file')}<span>${esc(state.fileName)}</span></div>
          <div class="import-note">DeepFin 原生支持 TXT 与 EPUB；PDF / DOCX 采用插件扩展（插件接口已就绪，解析插件后续上架）。</div>
          <div class="row wrap import-result-actions">
            <button type="button" class="btn primary" data-import-action="go-plugins">${icon('globe')} 前往插件市场</button>
            <button type="button" class="btn ghost" data-import-action="again">重新选择文件</button>
          </div>
        </div>`;
    }
    const errorHtml = state.error ? `
        <div class="import-error" role="alert">${icon('info')}<div><b>导入失败</b><div>${esc(state.error)}</div>${state.errorCode === 'MODEL_NOT_CONFIGURED' ? '' : ''}</div></div>` : '';
    const busyHtml = state.busy ? `
        <div class="import-progress" role="status"><span class="spinner" aria-hidden="true"></span><div><b>正在解析并导入《${esc(state.fileName)}》…</b><div class="muted small">TXT/EPUB 在本机解析章节与编码，通常只需片刻</div></div></div>` : '';
    const demoBusy = state.demoBusy ? 'disabled' : '';
    return `
      <label class="dropzone${state.busy || state.demoBusy ? ' is-busy' : ''}" id="dropzone" for="importFile" tabindex="0">
        <span class="drop-ic">${icon('upload')}</span>
        <span class="drop-title">${state.busy ? '正在上传并解析…' : '把文件拖到这里，或点击选择文件'}</span>
        <span class="drop-sub">支持 TXT / EPUB 原生解析；PDF / DOCX 需安装插件（会提示并跳转插件市场）</span>
        <span class="format-row"><span class="tag">TXT</span><span class="tag">EPUB</span><span class="tag">PDF · 需插件</span><span class="tag">DOCX · 需插件</span></span>
        <input type="file" id="importFile" accept=".txt,.epub,.pdf,.docx,text/plain,application/epub+zip,application/pdf" hidden ${state.busy || state.demoBusy ? 'disabled' : ''}>
      </label>
      ${state.fileName && state.busy ? `<div class="file-picked">${icon('file')}<span class="grow">${esc(state.fileName)}</span><span class="tiny muted">正在导入…</span></div>` : ''}
      ${busyHtml}
      ${errorHtml}
      <div data-import-q-slot>${qSectionHtml()}</div>
      <div class="modal-note">文件只在本机解析，不会上传到任何服务器；导入后先显示为「待分析」，分析完成才会生成口味报告。</div>`;
  };

  const footHtml = () => state.kind === 'done' || state.kind === 'needPlugin' ? '' : `
      <button type="button" class="btn ghost" data-import-action="cancel">取消</button>
      <button type="button" class="btn secondary" data-import-action="demo" ${state.busy || state.demoBusy ? 'disabled' : ''}>${icon('sparkles')} ${state.demoBusy ? '正在载入示例…' : '载入示例数据'}</button>`;

  const paint = () => {
    if (!modalEl) return;
    modalEl.innerHTML = `
      <div class="modal-head">
        <div><h2 class="modal-title">导入参考书</h2><p class="modal-sub">导入你喜欢的小说，知鱼会读懂它的文风与情节偏好。</p></div>
        <button type="button" class="icon-btn" data-import-action="close" aria-label="关闭" ${state.busy || state.demoBusy ? 'disabled' : ''}>${icon('x')}</button>
      </div>
      <div class="modal-body">${bodyHtml()}</div>
      <div class="modal-foot">${footHtml()}</div>`;
  };

  /** 只刷新问卷区（不替换 dropzone/文件输入，避免异步加载问卷时打断文件选择）；无槽位时退回整体重绘。 */
  const refreshQSection = () => {
    const slot = modalEl?.querySelector('[data-import-q-slot]');
    if (!slot) { paint(); return; }
    slot.innerHTML = qSectionHtml();
  };

  const scrollToQuestionnaire = (selector = '[data-import-q]', block = 'start') => {
    setTimeout(() => {
      try { modalEl?.querySelector(selector)?.scrollIntoView({ block, behavior: 'smooth' }); } catch { /* ignore */ }
    }, 30);
  };

  const loadQuestionnaire = async () => {
    const q = state.q;
    q.loading = true; q.error = '';
    refreshQSection();
    try {
      const data = await api.get('/taste/questionnaire');
      if (!modalEl) return;
      const questions = Array.isArray(data?.questions) ? data.questions : [];
      const savedRaw = data?.answers && typeof data.answers === 'object' ? data.answers : {};
      const saved = normalizeAnswers(questions, savedRaw);
      const hasSaved = Object.keys(saved).length > 0;
      const draft = hasSaved ? null : normalizeAnswers(questions, loadQuestionnaireDraft() || {});
      const initial = hasSaved ? saved : draft;
      Object.assign(q, {
        loaded: true, loading: false, error: '', questions, saved, answers: initial,
        answeredBefore: hasSaved, touched: !hasSaved && Object.keys(draft).length > 0,
        submitting: false, status: '',
      });
    } catch (err) {
      if (!modalEl) return;
      q.loading = false; q.loaded = false; q.error = errorText(err);
    }
    refreshQSection();
  };

  const setResultBook = (book, { demo = false } = {}) => {
    const q = state.q;
    state = {
      kind: 'done', busy: false, demoBusy: false, error: '', needPlugin: null, fileName: '',
      result: { ...book, sample: Boolean(book.sample || demo) },
      rating: Number.isInteger(book?.userRating) && book.userRating >= 1 && book.userRating <= 5 ? book.userRating : 0,
      note: String(book?.userNote || ''), savingRating: false, q,
    };
    paint();
    emit('books:changed');
    if (typeof onDone === 'function') { try { onDone(state.result); } catch { /* ignore */ } }
    toast(`已导入《${state.result.title || '未命名'}》`, 'success');
  };

  const uploadFile = async (file) => {
    if (!file || state.busy || state.demoBusy) return;
    const name = String(file.name || '未命名');
    const ext = extOf(name);
    state.error = ''; state.fileName = name;
    if (!ACCEPT_EXT.includes(ext)) {
      state.kind = 'idle';
      state.error = `不支持的文件类型 .${ext || '未知'}：请选择 TXT 或 EPUB 文件（PDF/DOCX 需安装插件）。`;
      paint();
      return;
    }
    if (ext === 'pdf' || ext === 'docx') {
      state.kind = 'needPlugin';
      state.needPlugin = {
        formatName: ext.toUpperCase(),
        message: ext === 'pdf'
          ? 'PDF 需在插件市场安装「PDF 解析插件」后导入（当前为占位条目：接口已就绪，解析插件后续上架）。'
          : 'DOCX 需在插件市场安装「DOCX 解析插件」后导入（当前为占位条目：接口已就绪，解析插件后续上架）。',
      };
      paint();
      return;
    }
    state.kind = 'idle'; state.busy = true; paint();
    try {
      const fd = new FormData();
      fd.append('file', file, name);
      const data = await api.upload('/books/import', fd);
      state.busy = false;
      setResultBook(data.book || {}, { demo: false });
    } catch (err) {
      state.busy = false; state.kind = 'idle';
      state.error = isModelConfigError(err) ? errorText(err) : (err?.code === 'FORMAT_PLUGIN_REQUIRED' ? `${err.message}` : errorText(err));
      state.errorCode = err?.code || '';
      paint();
    }
  };

  const loadDemo = async () => {
    if (state.busy || state.demoBusy) return;
    state.demoBusy = true; state.kind = 'idle'; state.error = ''; paint();
    try {
      const data = await api.post('/demo/seed', {});
      state.demoBusy = false;
      const book = (data && typeof data === 'object') ? { id: data.bookId, title: data.title || '雾港来信（示例）', author: data.author || 'DeepFin 示例', chapterCount: data.chapterCount, charCount: data.charCount, sample: true } : {};
      setResultBook(book, { demo: true });
    } catch (err) {
      state.demoBusy = false;
      state.error = errorText(err);
      paint();
    }
  };

  const modal = openModal({
    className: 'modal-import',
    ariaLabel: '导入参考书',
    html: '<div class="modal-loading"><span class="spinner"></span> 加载中…</div>',
    onMount(el) {
      modalEl = el;
      paint();
      void loadQuestionnaire();
      el.addEventListener('click', async (ev) => {
        const starBtn = ev.target.closest('[data-import-star]');
        if (starBtn) {
          if (state.kind !== 'done' || state.savingRating) return;
          const n = Number(starBtn.dataset.importStar);
          state.rating = n >= 1 && n <= 5 ? n : 0;
          paint();
          return;
        }
        const btn = ev.target.closest('[data-import-action]');
        if (!btn) return;
        const action = btn.dataset.importAction;
        if (action === 'q-toggle') {
          if (state.savingRating || state.q.submitting || state.q.loading) return;
          if (!state.q.loaded || state.q.error) { void loadQuestionnaire(); return; }
          state.q.open = !state.q.open;
          paint();
          if (state.q.open) scrollToQuestionnaire('[data-import-q]', 'start');
          return;
        }
        if (action === 'q-retry') {
          if (state.savingRating || state.q.submitting) return;
          void loadQuestionnaire();
          return;
        }
        if (action === 'cancel' || action === 'close' || action === 'finish') {
          if (state.busy || state.demoBusy || state.savingRating) return;
          closeModal();
        } else if (action === 'save-rating') {
          if (state.busy || state.demoBusy || state.savingRating) return;
          const id = state.result?.id;
          if (!id) { closeModal(); return; }
          const q = state.q;
          if (q.loaded && !q.error) {
            const errors = validateAnswers(q.questions, q.answers);
            if (errors.length) {
              q.open = true; state.error = '';
              paint();
              toast(errors[0].message, 'warn');
              scrollToQuestionnaire(`[data-q-item="${errors[0].id}"]`, 'center');
              return;
            }
          }
          const collected = q.loaded && !q.error ? collectAnswers(q.questions, q.answers) : {};
          const savedNorm = q.saved || {};
          const dirty = Boolean(q.loaded && !q.error && q.touched && JSON.stringify(collected) !== JSON.stringify(savedNorm));
          const clearing = dirty && Object.keys(collected).length === 0;
          state.savingRating = true; state.error = '';
          q.submitting = dirty && !clearing;
          q.status = dirty ? (clearing ? '正在清空口味问卷…' : '正在生成临时口味画像（可能需要一会儿）…') : '';
          paint();
          const patchTask = api.patch(`/books/${encodeURIComponent(id)}`, { userRating: state.rating >= 1 ? state.rating : null, userNote: String(state.note || '').trim() })
            .then((data) => ({ ok: true, data })).catch((err) => ({ ok: false, err }));
          const qTask = dirty
            ? (clearing ? api.del('/taste/questionnaire') : api.post('/taste/questionnaire', { answers: collected }))
              .then((data) => ({ ok: true, data })).catch((err) => ({ ok: false, err }))
            : Promise.resolve(null);
          const [pRes, qRes] = await Promise.all([patchTask, qTask]);
          if (pRes.ok) {
            if (state.result) { state.result.userRating = state.rating >= 1 ? state.rating : null; state.result.userNote = String(state.note || '').trim(); }
            const b = pRes.data?.book;
            if (b) { state.rating = Number.isInteger(b.userRating) ? b.userRating : 0; state.note = String(b.userNote || ''); }
          }
          if (qRes && qRes.ok) {
            q.answers = normalizeAnswers(q.questions, clearing ? {} : collected);
            q.saved = collectAnswers(q.questions, q.answers);
            q.answeredBefore = Object.keys(q.saved).length > 0;
            q.touched = false; q.status = '';
            clearQuestionnaireDraft();
          }
          if (pRes.ok && (!qRes || qRes.ok)) {
            state.savingRating = false; q.submitting = false; q.status = '';
            emit('books:changed');
            emit('taste:changed', { questionnaire: Boolean(qRes), fallback: Boolean(qRes?.data?.fallback) });
            closeModal();
            let msg = qRes ? '已保存评分、说明和口味问卷' : '已保存评分与说明';
            if (qRes && qRes.data?.fallback) msg += '（未配置模型，已用本地模板生成临时画像）';
            toast(msg, 'success');
          } else {
            state.savingRating = false; q.submitting = false; q.status = '';
            const errs = [];
            if (!pRes.ok) errs.push(`评分/说明保存失败：${errorText(pRes.err)}`);
            if (qRes && !qRes.ok) errs.push(`问卷保存失败：${errorText(qRes.err)}`);
            state.error = errs.join('；');
            paint();
            toast(errs.join('；'), 'error');
          }
        } else if (action === 'demo') loadDemo();
        else if (action === 'go-plugins') { closeModal(); navigate('/plugins'); setTimeout(() => { const el2 = document.getElementById('marketSection'); el2?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 80); }
        else if (action === 'open-book') {
          const id = state.result?.id;
          closeModal();
          if (id) navigate(`/book/${encodeURIComponent(id)}`);
        } else if (action === 'again') {
          state = {
            kind: 'idle', fileName: '', busy: false, error: '', needPlugin: null, result: null, demoBusy: false,
            rating: 0, note: '', savingRating: false, q: newQState(),
          };
          paint();
          void loadQuestionnaire();
        }
      });
      el.addEventListener('input', (ev) => {
        const note = ev.target.closest('[data-import-note]');
        if (note) { state.note = note.value; return; }
        if (applyQuestionnaireInput(ev, state.q.questions, state.q.answers)) {
          state.q.touched = true;
          saveQuestionnaireDraft(collectAnswers(state.q.questions, state.q.answers));
        }
      });
      el.addEventListener('change', (ev) => {
        const input = ev.target.closest('#importFile');
        if (input && input.files && input.files[0]) { const f = input.files[0]; input.value = ''; uploadFile(f); return; }
        const res = applyQuestionnaireChange(ev, state.q.questions, state.q.answers);
        if (!res.changed) return;
        if (res.message) toast(res.message, 'warn');
        state.q.touched = true;
        saveQuestionnaireDraft(collectAnswers(state.q.questions, state.q.answers));
        syncQuestionnaireDom(modalEl || el, state.q.questions, state.q.answers);
      });
      el.addEventListener('dragover', (ev) => {
        const dz = ev.target.closest('#dropzone');
        if (dz) { ev.preventDefault(); dz.classList.add('drag-over'); }
      });
      el.addEventListener('dragleave', (ev) => {
        const dz = ev.target.closest('#dropzone');
        if (dz) dz.classList.remove('drag-over');
      });
      el.addEventListener('drop', (ev) => {
        const dz = ev.target.closest('#dropzone');
        if (!dz) return;
        ev.preventDefault(); dz.classList.remove('drag-over');
        const file = ev.dataTransfer?.files?.[0];
        if (file) uploadFile(file);
      });
      el.addEventListener('keydown', (ev) => {
        if ((ev.key === 'Enter' || ev.key === ' ') && ev.target.closest('#dropzone') && state.kind === 'idle' && !state.busy && !state.demoBusy) {
          ev.preventDefault(); el.querySelector('#importFile')?.click();
        }
      });
    },
    onClose() { modalEl = null; },
  });
  return modal;
}