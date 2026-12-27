/**
 * 项目图片库选择器（章节插图 / 画图工坊复用）：
 * - 列出 GET /projects/:id/images（AI 生成图 + 上传图）；
 * - 选择 → onPick(image) 回调（图片记录含 id/url/file/caption/...）；
 * - 临时上传本地图片（PNG/JPG/WEBP）：POST /projects/:id/images（multipart file + caption），成功后自动选中并回调；
 * - 每张图可编辑图注（PATCH /projects/:id/images/:imageId {caption}）。
 */
import * as api from './api.js';
import { openModal, closeModal, icon, esc, toast, errorText, timeAgo } from './ui.js';

export async function openImagePicker({ projectId, onPick, title = '选择插图' } = {}) {
  let el = null;
  let loading = true;
  let loadError = '';
  let items = [];
  let busyId = null;
  let uploading = false;
  let captionDraft = '';
  let uploadError = '';

  const load = async () => {
    loading = true; loadError = '';
    try {
      const data = await api.get(`/projects/${encodeURIComponent(projectId)}/images`);
      items = Array.isArray(data?.items) ? data.items : [];
    } catch (err) { loadError = errorText(err); }
    loading = false;
  };

  const html = () => {
    const body = loading
      ? '<div class="loading-block"><span class="spinner"></span> 正在读取项目图片库…</div>'
      : loadError
        ? `<div class="import-error" role="alert">${icon('info')}<div><b>图片库读取失败</b><div>${esc(loadError)}</div></div></div><div class="row wrap justify-center"><button type="button" class="btn secondary" data-pick-action="reload">${icon('refresh')} 重试</button></div>`
        : items.length === 0
          ? `<div class="empty picker-empty"><div class="empty-ic">${icon('image')}</div><h3>图片库还是空的</h3><p>在下方上传一张本地图片（PNG/JPG/WEBP）；也可以在人物图鉴里生成形象图——它们都会进入同一个项目图片库，随时可插入章节。</p></div>`
          : `<div class="picker-grid">${items.map((img) => `<div class="picker-card">
              <button type="button" class="picker-thumb" data-pick-action="pick" data-id="${esc(img.id)}" title="使用这张图片" ${busyId ? 'disabled' : ''}><img src="${esc(api.mediaUrl(img.url))}" alt="${esc(img.caption || '图片')}" loading="lazy"></button>
              <div class="picker-meta"><span class="tag">${img.type === 'generated' ? 'AI 生成' : '上传'}</span>${img.characterId ? '<span class="tag accent">人物形象</span>' : ''}<span class="tiny muted">${esc(timeAgo(img.createdAt))}</span></div>
              <div class="picker-cap-row"><input class="input picker-cap" data-pick-caption="${esc(img.id)}" value="${esc(img.caption || '')}" placeholder="图注 / 情节描述（可编辑）" maxlength="300" aria-label="图注"><button type="button" class="btn ghost sm" data-pick-action="save-caption" data-id="${esc(img.id)}" ${busyId ? 'disabled' : ''} title="保存图注">${icon('check')}</button></div>
              <button type="button" class="btn primary sm picker-pick-btn" data-pick-action="pick" data-id="${esc(img.id)}" ${busyId ? 'disabled' : ''}>${icon('plus')} 插入这张</button>
            </div>`).join('')}</div>`;
    return `
      <div class="modal-head"><div><h2 class="modal-title">${esc(title)}</h2><p class="modal-sub">从本作品的图片库选择，或临时上传一张本地图片（PNG / JPG / WEBP）。插入后默认把图注作为图片说明，可在编辑区修改与调整宽度。</p></div><button type="button" class="icon-btn" data-pick-action="cancel" aria-label="关闭" ${uploading ? 'disabled' : ''}>${icon('x')}</button></div>
      <div class="modal-body">
        <div class="picker-upload">
          <label class="f-label" for="pickerCaption">上传本地图片（会自动进入项目图片库并立即插入）</label>
          <div class="row gap-6 wrap">
            <input id="pickerCaption" class="input grow" placeholder="图注 / 情节描述（可选，之后也能改）" maxlength="300" value="${esc(captionDraft)}" ${uploading ? 'disabled' : ''}>
            <input type="file" id="pickerFile" accept="image/png,image/jpeg,image/webp" hidden ${uploading ? 'disabled' : ''}>
            <button type="button" class="btn secondary" data-pick-action="upload" ${uploading ? 'disabled' : ''}>${uploading ? '<span class="spinner sm"></span> 正在上传…' : `${icon('upload')} 上传本地图片`}</button>
          </div>
          ${uploadError ? `<div class="field-note warn">${esc(uploadError)}</div>` : '<div class="field-note">仅支持 PNG / JPG / WEBP（按文件头校验，≤ 8MB）；上传的图片可在此后继续用于其它章节与画图工坊。</div>'}
        </div>
        ${body}
      </div>
      <div class="modal-foot"><span class="tiny muted grow">共 ${items.length} 张图片 · 来自本项目图片库</span><button type="button" class="btn ghost" data-pick-action="cancel" ${uploading ? 'disabled' : ''}>取消</button></div>`;
  };

  const paint = () => { if (el) el.innerHTML = html(); };

  const pick = (img) => {
    const copy = { ...img };
    closeModal();
    try { if (typeof onPick === 'function') onPick(copy); } catch (err) { console.error(err); toast(errorText(err), 'error'); }
  };

  openModal({
    className: 'modal-wide modal-picker', ariaLabel: title, html: html(),
    onMount(node) {
      el = node;
      node.addEventListener('input', (ev) => {
        if (ev.target.id === 'pickerCaption') { captionDraft = ev.target.value; uploadError = ''; }
      });
      node.addEventListener('keydown', (ev) => {
        if (ev.target.id === 'pickerCaption' && ev.key === 'Enter') { ev.preventDefault(); el?.querySelector('#pickerFile')?.click(); }
      });
      node.addEventListener('change', async (ev) => {
        if (ev.target.id !== 'pickerFile') return;
        const file = ev.target.files?.[0];
        ev.target.value = '';
        if (!file) return;
        const capInput = el?.querySelector('#pickerCaption');
        const cap = String(capInput?.value || captionDraft || '').trim();
        uploading = true; uploadError = ''; paint();
        try {
          const fd = new FormData();
          fd.append('file', file, file.name || 'image');
          if (cap) fd.append('caption', cap);
          const data = await api.upload(`/projects/${encodeURIComponent(projectId)}/images`, fd);
          uploading = false;
          toast('图片已上传并加入项目图片库', 'success');
          pick(data?.image || null);
        } catch (err) {
          uploading = false; uploadError = errorText(err); paint();
          toast(uploadError, 'error');
        }
      });
      node.addEventListener('click', async (ev) => {
        const btn = ev.target.closest('[data-pick-action]');
        if (!btn || btn.disabled) return;
        const action = btn.dataset.pickAction;
        if (action === 'cancel') { if (!uploading) closeModal(); return; }
        if (action === 'reload') { paint(); await load(); paint(); return; }
        if (action === 'upload') { el?.querySelector('#pickerFile')?.click(); return; }
        if (action === 'pick') {
          const img = items.find((x) => x.id === btn.dataset.id);
          if (img && !busyId) pick(img);
          return;
        }
        if (action === 'save-caption') {
          const id = btn.dataset.id;
          const input = el?.querySelector(`[data-pick-caption="${id}"]`);
          busyId = id; paint();
          try {
            const data = await api.patch(`/projects/${encodeURIComponent(projectId)}/images/${encodeURIComponent(id)}`, { caption: String(input?.value || '') });
            const idx = items.findIndex((x) => x.id === id);
            if (idx >= 0 && data?.image) items[idx] = data.image;
            toast('图注已保存', 'success');
          } catch (err) { toast(errorText(err), 'error'); }
          busyId = null; paint();
        }
      });
      load().then(paint);
    },
    onClose() { el = null; },
  });
}
