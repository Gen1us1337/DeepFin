/**
 * 知鱼 DeepFin · 导入参考书弹窗
 * 真实上传（multipart 字段 file）到 POST /api/v1/books/import，支持 TXT / EPUB（拖拽 + 选择文件）。
 * 选择 .pdf / .docx 时提示需在插件市场安装对应插件，并可一键跳到 #/plugins；上传后展示解析结果或错误。
 * 「载入示例数据」调用 POST /api/v1/demo/seed（标注示例，不调用模型）。
 */
import * as api from './api.js';
import { openModal, closeModal, icon, esc, toast, errorText, emit, isModelConfigError } from './ui.js';
import { navigate } from './router.js';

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
  let state = { kind: 'idle', fileName: '', busy: false, error: '', needPlugin: null, result: null, demoBusy: false };
  let modalEl = null;

  const bodyHtml = () => {
    if (state.kind === 'done' && state.result) {
      const b = state.result;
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
          <div class="row wrap import-result-actions">
            <button type="button" class="btn primary" data-import-action="open-book">${icon('book-open')} 查看书籍</button>
            <button type="button" class="btn secondary" data-import-action="again">${icon('plus')} 继续导入</button>
            <button type="button" class="btn ghost" data-import-action="finish">完成</button>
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

  const setResultBook = (book, { demo = false } = {}) => {
    state = { kind: 'done', busy: false, demoBusy: false, error: '', needPlugin: null, fileName: '', result: { ...book, sample: Boolean(book.sample || demo) } };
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
      el.addEventListener('click', (ev) => {
        const btn = ev.target.closest('[data-import-action]');
        if (!btn) return;
        const action = btn.dataset.importAction;
        if (action === 'cancel' || action === 'close' || action === 'finish') {
          if (state.busy || state.demoBusy) return;
          closeModal();
        } else if (action === 'demo') loadDemo();
        else if (action === 'go-plugins') { closeModal(); navigate('/plugins'); setTimeout(() => { const el2 = document.getElementById('marketSection'); el2?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 80); }
        else if (action === 'open-book') {
          const id = state.result?.id;
          closeModal();
          if (id) navigate(`/book/${encodeURIComponent(id)}`);
        } else if (action === 'again') { state = { kind: 'idle', fileName: '', busy: false, error: '', needPlugin: null, result: null, demoBusy: false }; paint(); }
      });
      el.addEventListener('change', (ev) => {
        const input = ev.target.closest('#importFile');
        if (input && input.files && input.files[0]) { const f = input.files[0]; input.value = ''; uploadFile(f); }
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
