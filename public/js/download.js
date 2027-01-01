/**
 * 下载 / 桌面保存统一助手（v0.4.2）：
 *  - 桌面端（window.deepfinDesktop.saveFile 存在）：把数据交给 Electron 主进程用原生保存对话框写文件；
 *    成功 toast「已保存：<文件名>」；取消不提示；权限失败自动改存到应用数据目录 exports 并弹应用内提示；
 *  - 浏览器模式（无桌面桥）：保持原有 <a download> + URL.createObjectURL 行为（E2E/浏览器版不变）。
 *  - downloadWithAuth：fetch 附件（带 Authorization、解析 Content-Disposition 中文文件名）后调用 saveBlob。
 */
import * as api from './api.js';
import { errorText, toast, openModal, closeModal, esc, copyText, icon } from './ui.js';

export function filenameFromDisposition(header, fallback = 'download.bin') {
  const h = String(header || '');
  const star = /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(h);
  if (star) { try { return decodeURIComponent(star[1].trim().replace(/^"|"$/g, '')); } catch { /* fallthrough */ } }
  const plain = /filename\s*=\s*"([^"]+)"/i.exec(h) || /filename\s*=\s*([^;]+)/i.exec(h);
  if (plain) return plain[1].trim().replace(/^"|"$/g, '');
  return fallback;
}

/** 根据文件名推断原生保存对话框的 filters（未知扩展名返回空数组，由主进程省略 filters）。 */
export function filtersForName(name) {
  const ext = String(name || '').toLowerCase().split('.').pop() || '';
  const map = {
    md: [{ name: 'Markdown 文件', extensions: ['md'] }],
    html: [{ name: 'HTML 网页', extensions: ['html', 'htm'] }],
    htm: [{ name: 'HTML 网页', extensions: ['html', 'htm'] }],
    txt: [{ name: '文本文件', extensions: ['txt'] }],
    zip: [{ name: 'ZIP 压缩包', extensions: ['zip'] }],
    epub: [{ name: 'EPUB 电子书', extensions: ['epub'] }],
    png: [{ name: 'PNG 图片', extensions: ['png'] }],
    jpg: [{ name: 'JPEG 图片', extensions: ['jpg', 'jpeg'] }],
    jpeg: [{ name: 'JPEG 图片', extensions: ['jpg', 'jpeg'] }],
    webp: [{ name: 'WebP 图片', extensions: ['webp'] }],
    json: [{ name: 'JSON 文件', extensions: ['json'] }],
  };
  return map[ext] ? map[ext].map((f) => ({ ...f, extensions: [...f.extensions] })) : [];
}

function baseNameOf(p) {
  const s = String(p || '').replace(/\\/g, '/');
  const i = s.lastIndexOf('/');
  return (i >= 0 ? s.slice(i + 1) : s) || '文件';
}

function showFallbackNotice(result) {
  const fullPath = String(result?.path || '');
  openModal({
    className: 'modal-md modal-save-fallback',
    ariaLabel: '文件已改存到应用数据目录',
    html: `<div class="modal-head"><div><h2 class="modal-title">文件已改存到应用数据目录</h2><p class="modal-sub">所选位置没有写入权限，文件已安全保存到下面的路径。</p></div><button type="button" class="icon-btn" data-modal-close aria-label="关闭">${icon('x')}</button></div>
      <div class="modal-body">
        <div class="save-fallback-note">所选位置没有写入权限（应用当前以受限权限运行，可能由自动化/受限方式启动），文件已改存到：</div>
        <code class="save-fallback-path" data-save-fallback-path tabindex="0">${esc(fullPath)}</code>
        <div class="save-fallback-filename">文件名：${esc(baseNameOf(fullPath))} · 之后再导出仍可正常保存；也可以关闭受限启动后重试原位置。</div>
      </div>
      <div class="modal-foot"><button type="button" class="btn secondary" data-save-action="copy-path">${icon('copy')} 复制路径</button><button type="button" class="btn primary" data-modal-close>知道了</button></div>`,
    onMount(el) {
      el.addEventListener('click', async (ev) => {
        if (ev.target.closest('[data-modal-close]')) { closeModal(); return; }
        if (!ev.target.closest('[data-save-action="copy-path"]')) return;
        const ok = await copyText(fullPath);
        toast(ok ? '已复制完整路径' : '复制失败，请手动选中路径复制', ok ? 'success' : 'warn');
      });
    },
  });
}

/**
 * 保存 Blob / ArrayBuffer / TypedArray 为文件。
 * 桌面端返回主进程结果（{saved, canceled?, fallback?, path?, originalPath?, error?} + desktop:true）并负责成功/回退 UI；
 * 浏览器端触发 <a download>，返回 {saved:true, desktop:false, browser:true, filename}。
 * 桌面保存失败会抛出带中文说明的 Error（调用方 toast errorText）。
 */
export async function saveBlob(blobOrArrayBuffer, filename, { filters } = {}) {
  const name = String(filename || 'download.bin');
  const desk = typeof window !== 'undefined' ? window.deepfinDesktop : null;
  if (desk && typeof desk.saveFile === 'function') {
    let data;
    if (blobOrArrayBuffer instanceof ArrayBuffer) data = blobOrArrayBuffer;
    else if (ArrayBuffer.isView(blobOrArrayBuffer)) data = blobOrArrayBuffer.buffer.slice(blobOrArrayBuffer.byteOffset, blobOrArrayBuffer.byteOffset + blobOrArrayBuffer.byteLength);
    else if (blobOrArrayBuffer && typeof blobOrArrayBuffer.arrayBuffer === 'function') data = await blobOrArrayBuffer.arrayBuffer();
    else throw new Error('文件内容无效：需要 Blob 或 ArrayBuffer');
    const useFilters = (Array.isArray(filters) && filters.length ? filters : filtersForName(name));
    let res;
    try { res = await desk.saveFile({ suggestedName: name, filters: useFilters, data }); }
    catch (err) { throw new Error(`保存文件失败：${err?.message || '无法连接桌面保存服务'}`); }
    if (!res || typeof res !== 'object') throw new Error('保存文件失败：桌面保存服务没有返回结果');
    if (res.canceled) return { saved: false, canceled: true, desktop: true, filename: name };
    if (!res.saved) throw new Error(res.error || '保存文件失败');
    const finalName = baseNameOf(res.path || name);
    if (res.fallback) showFallbackNotice(res);
    else toast(`已保存：${finalName}`, 'success');
    return { ...res, desktop: true, filename: finalName };
  }
  // 浏览器模式：保持原有 <a download> 逻辑
  let blob = blobOrArrayBuffer;
  if (!(blob instanceof Blob)) {
    const parts = [];
    if (blobOrArrayBuffer instanceof ArrayBuffer) parts.push(new Uint8Array(blobOrArrayBuffer));
    else if (ArrayBuffer.isView(blobOrArrayBuffer)) parts.push(blobOrArrayBuffer);
    else parts.push(String(blobOrArrayBuffer ?? ''));
    blob = new Blob(parts);
  }
  const objUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = objUrl; a.download = name; a.rel = 'noopener'; a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { try { a.remove(); } catch { /* ignore */ } URL.revokeObjectURL(objUrl); }, 1500);
  return { saved: true, desktop: false, browser: true, filename: name };
}

/**
 * 带认证下载：fetch → 解析文件名 → saveBlob（桌面原生保存 / 浏览器 a[download]）。
 * @param {string} url 同源接口路径（如 /projects/p_x/export?format=txt）
 * @param {{fallbackName?:string, filters?:Array}} [opts]
 * @returns {Promise<{filename:string, bytes:number, desktop:boolean, saved:boolean, canceled?:boolean, fallback?:boolean, path?:string}>}
 */
export async function downloadWithAuth(url, { fallbackName = 'download.bin', filters } = {}) {
  const headers = {};
  const token = api.getToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  // 调用方传 /projects/...（与 api.* 相同的无前缀写法）；统一补全 /api/v1 前缀
  const full = String(url || '').startsWith('/api/') ? url : `/api/v1${String(url || '').startsWith('/') ? '' : '/'}${url}`;
  let res;
  try { res = await fetch(full, { headers }); } catch { throw new Error('网络错误：无法连接本地服务，请确认应用仍在运行'); }
  if (res.status === 401) { window.dispatchEvent(new Event('deepfin:auth-required')); throw new Error('需要 API Token：请重新输入令牌后重试'); }
  if (!res.ok) {
    let msg = `导出失败（HTTP ${res.status}）`;
    try { const j = await res.json(); msg = j?.error?.message || msg; } catch { /* ignore */ }
    throw new Error(msg);
  }
  const blob = await res.blob();
  const filename = filenameFromDisposition(res.headers.get('content-disposition'), fallbackName);
  const result = await saveBlob(blob, filename, { filters: filters && filters.length ? filters : filtersForName(filename) });
  return { ...result, filename: result.filename || filename, bytes: blob.size };
}

export { errorText };
