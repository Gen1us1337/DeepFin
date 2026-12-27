/**
 * 认证下载助手：导出接口返回附件（TXT/MD/ZIP/EPUB）。
 * 浏览器直接 <a href> 无法附带 Authorization 头，因此用 fetch + Blob 下载：
 *  - 自动带 API Token（启用时）；
 *  - 从 Content-Disposition 的 filename*=UTF-8''… 解析中文文件名；
 *  - 失败时返回中文错误（401 / 404 / JSON error）。
 */
import * as api from './api.js';
import { errorText } from './ui.js';

export function filenameFromDisposition(header, fallback = 'download.bin') {
  const h = String(header || '');
  const star = /filename\*\s*=\s*UTF-8''([^;]+)/i.exec(h);
  if (star) { try { return decodeURIComponent(star[1].trim().replace(/^"|"$/g, '')); } catch { /* fallthrough */ } }
  const plain = /filename\s*=\s*"([^"]+)"/i.exec(h) || /filename\s*=\s*([^;]+)/i.exec(h);
  if (plain) return plain[1].trim().replace(/^"|"$/g, '');
  return fallback;
}

/**
 * 带认证下载并触发浏览器保存。
 * @param {string} url 同源接口路径（如 /projects/p_x/export?format=txt）
 * @param {{fallbackName?:string}} [opts]
 * @returns {Promise<{filename:string, bytes:number}>}
 */
export async function downloadWithAuth(url, { fallbackName = 'download.bin' } = {}) {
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
  const objUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = objUrl; a.download = filename; a.rel = 'noopener'; a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { try { a.remove(); } catch { /* ignore */ } URL.revokeObjectURL(objUrl); }, 1500);
  return { filename, bytes: blob.size };
}

export { errorText };
