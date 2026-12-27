/**
 * 知鱼 DeepFin · UI 基础工具（无依赖）
 * 提供：HTML 转义、格式化（字数/时间/日期）、封面与关键词派生、toast、模态框管理器、确认弹窗、
 * 剪贴板复制、错误文案映射、分析阶段中文名、简单事件总线 bus。
 *
 * 安全：所有动态文本经 esc() 转义后再拼入模板；页面文案中不写内联 style/onclick（与 CSP 兼容，
 * 进度条宽度等由 JS 通过 element.style 属性设置）。
 */
import { icon } from './icons.js';
export { icon };

/** 事件总线：在 document 上派发冒泡的 CustomEvent(name, {detail})，外壳与页面都能监听（'books:changed' / 'works:changed' / 'plugins:changed' / 'shell:refresh'）。 */
export function emit(name, detail) { document.dispatchEvent(new CustomEvent(name, { detail, bubbles: true })); }
export function on(name, fn) { const h = (ev) => fn(ev.detail); document.addEventListener(name, h); return () => document.removeEventListener(name, h); }

export function $(sel, root = document) { return root.querySelector(sel); }
export function $$(sel, root = document) { return Array.from(root.querySelectorAll(sel)); }

/** 转义 HTML 文本/属性值。 */
export function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/** 截断长文本（保留完整字符，不加省略点时可传 suffix）。 */
export function clipText(value, max = 80, suffix = '…') {
  const s = String(value ?? '');
  return s.length > max ? s.slice(0, max) + suffix : s;
}

/** 字数：≥1 万显示「x.x 万字」，否则千分位 + 字。 */
export function fmtWords(n) {
  n = Number(n) || 0;
  if (n >= 10000) return `${(n / 10000).toFixed(1).replace(/\.0$/, '')} 万字`;
  return `${n.toLocaleString('zh-CN')} 字`;
}

export function fmtNum(n) { return (Number(n) || 0).toLocaleString('zh-CN'); }

function pad2(n) { return String(n).padStart(2, '0'); }
function toDate(iso) {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** 绝对时间：YYYY-MM-DD HH:mm（本地时区）。 */
export function fmtDateTime(iso) {
  const d = toDate(iso);
  if (!d) return '—';
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

/** 相对时间：刚刚 / N 分钟前 / N 小时前 / N 天前 / 日期。 */
export function timeAgo(iso) {
  const d = toDate(iso);
  if (!d) return '—';
  const diff = Date.now() - d.getTime();
  if (diff < 60 * 1000) return '刚刚';
  if (diff < 60 * 60 * 1000) return `${Math.floor(diff / 60000)} 分钟前`;
  if (diff < 24 * 60 * 60 * 1000) return `${Math.floor(diff / 3600000)} 小时前`;
  if (diff < 30 * 24 * 60 * 60 * 1000) return `${Math.floor(diff / 86400000)} 天前`;
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function hashString(str) {
  let h = 0;
  const s = String(str ?? '');
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h;
}

/** CSS 封面（不使用外链图片）：根据种子（书 id/标题）选 cv-1..cv-7 渐变主题。 */
export function coverHtml(title, author, seed, cls = '') {
  const cv = (hashString(seed || title || 'DeepFin') % 7) + 1;
  return `<span class="cover ${cls} cv-${cv}"><span class="cover-title">${esc(clipText(title || '未命名', 24, ''))}</span><span class="cover-author">${esc(clipText(author || '', 16, ''))}</span></span>`;
}

/** 从单书档案派生「口味关键词」：偏好情节类型 + 文风标签 + 雷点类型（≤6 个，去重）。 */
export function deriveKeywords(profile) {
  const out = [];
  const push = (v) => {
    const s = String(v || '').trim();
    if (s && s !== '未分类' && !out.includes(s)) out.push(s);
  };
  for (const p of profile?.plot_type_profiles || []) push(p.type);
  for (const s of profile?.style || []) push(s.dimension);
  for (const a of profile?.avoids || []) push(a.type);
  for (const s of profile?.structure || []) push(s.aspect);
  for (const c of profile?.content || []) push(c.aspect);
  return out.slice(0, 6);
}

/** 设置进度条宽度（CSP 下用 CSSOM 属性而非内联 style 属性字符串）。 */
export function setProgressWidth(el, percent) {
  if (!el) return;
  const p = Math.max(0, Math.min(100, Number(percent) || 0));
  el.style.width = `${p}%`;
}

/** 复制文本到剪贴板（Clipboard API → 隐藏 textarea 回退）。 */
export async function copyText(text) {
  const value = String(text ?? '');
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch { /* 回退 */ }
  try {
    const ta = document.createElement('textarea');
    ta.value = value;
    ta.setAttribute('readonly', '');
    ta.className = 'clipboard-proxy';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch { return false; }
}

/** 复制并 toast 提示。 */
export async function copyWithToast(text, okMessage = '已复制到剪贴板') {
  const ok = await copyText(text);
  toast(ok ? okMessage : '复制失败：请手动选择文本复制', ok ? 'success' : 'error');
  return ok;
}

// ---------------------------------------------------------------------------
// Toast
// ---------------------------------------------------------------------------

/** 轻提示：kind ∈ info | success | error | warn；自动消失（错误停留更久）。 */
export function toast(message, kind = 'info', { timeoutMs } = {}) {
  let root = document.getElementById('toastRoot');
  if (!root) {
    root = document.createElement('div');
    root.id = 'toastRoot';
    root.setAttribute('aria-live', 'polite');
    document.body.appendChild(root);
  }
  const el = document.createElement('div');
  el.className = `toast toast-${kind}`;
  el.setAttribute('role', kind === 'error' ? 'alert' : 'status');
  const ic = kind === 'success' ? 'check' : kind === 'error' ? 'info' : kind === 'warn' ? 'info' : 'info';
  el.innerHTML = `${icon(ic)}<span class="toast-msg">${esc(message)}</span><button type="button" class="toast-x" aria-label="关闭提示">${icon('x')}</button>`;
  const remove = () => {
    if (!el.isConnected) return;
    el.classList.add('out');
    setTimeout(() => el.remove(), 180);
  };
  el.querySelector('.toast-x')?.addEventListener('click', remove);
  root.appendChild(el);
  while (root.children.length > 4) root.firstElementChild?.remove();
  const ms = timeoutMs ?? (kind === 'error' ? 6000 : 3200);
  setTimeout(remove, ms);
}

// ---------------------------------------------------------------------------
// 模态框管理（含焦点圈定 / Esc / 遮罩关闭 / 还原焦点）
// ---------------------------------------------------------------------------

let modal = null; // { overlay, dialog, onClose, lastFocus, dismissible, keyHandler }

/** 是否有打开的模态框。 */
export function hasModal() { return Boolean(modal); }

/**
 * 打开模态框。html 为 .modal 内部内容（通常包含 .modal-head / .modal-body / .modal-foot）。
 * @param {object} opts {html, className?, ariaLabel?, onMount?(dialogEl), onClose?(result), dismissible?, initialFocus?}
 */
export function openModal({ html, className = '', ariaLabel = '', onMount, onClose, dismissible = true, initialFocus }) {
  closeModal(undefined, { silent: true });
  const root = document.getElementById('overlayRoot') || document.body;
  const overlay = document.createElement('div');
  overlay.className = 'overlay';
  overlay.dataset.overlay = 'backdrop';
  const dialog = document.createElement('div');
  dialog.className = `modal ${className}`.trim();
  dialog.setAttribute('role', 'dialog');
  dialog.setAttribute('aria-modal', 'true');
  dialog.setAttribute('aria-label', ariaLabel || '对话框');
  dialog.tabIndex = -1;
  dialog.innerHTML = html;
  overlay.appendChild(dialog);
  root.appendChild(overlay);

  const prev = { overlay: null, dismissible: true };
  if (modal) { prev.overlay = modal.overlay; prev.dismissible = modal.dismissible; }
  const state = {
    overlay, dialog, onClose: typeof onClose === 'function' ? onClose : null, dismissible,
    lastFocus: document.activeElement instanceof HTMLElement ? document.activeElement : null,
  };
  const focusables = () => $$('a[href],button:not([disabled]),input:not([disabled]):not([type="hidden"]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])', dialog).filter((el) => el.offsetParent !== null || el === document.activeElement);
  const keyHandler = (ev) => {
    if (!modal || modal.overlay !== overlay) return;
    if (ev.key === 'Escape') {
      if (state.dismissible) { ev.preventDefault(); closeModal('escape'); }
      return;
    }
    if (ev.key === 'Tab') {
      const list = focusables();
      if (list.length === 0) { ev.preventDefault(); dialog.focus(); return; }
      const first = list[0]; const last = list[list.length - 1];
      if (ev.shiftKey && (document.activeElement === first || document.activeElement === dialog)) { ev.preventDefault(); last.focus(); }
      else if (!ev.shiftKey && document.activeElement === last) { ev.preventDefault(); first.focus(); }
    }
  };
  document.addEventListener('keydown', keyHandler, true);
  overlay.addEventListener('mousedown', (ev) => {
    if (ev.target === overlay && state.dismissible && modal?.overlay === overlay) closeModal('backdrop');
  });
  state.keyHandler = keyHandler;
  modal = state;
  document.body.classList.add('modal-open');
  try { onMount?.(dialog); } catch (err) { console.error('modal mount failed', err); }
  // 初始焦点
  setTimeout(() => {
    if (!modal || modal.overlay !== overlay) return;
    let target = initialFocus ? dialog.querySelector(initialFocus) : null;
    if (!target) target = dialog.querySelector('input:not([type="hidden"]):not([disabled]),textarea:not([disabled]),select:not([disabled]),button.primary:not([disabled])') || focusables()[0] || dialog;
    try { target.focus({ preventScroll: true }); } catch { /* ignore */ }
  }, 30);
  return state;
}

/** 关闭当前模态框（可传结果给 onClose）；silent=true 时不触发 onClose、不恢复焦点（内部替换时用）。 */
export function closeModal(result, { silent = false } = {}) {
  if (!modal) return;
  const m = modal;
  modal = null;
  document.removeEventListener('keydown', m.keyHandler, true);
  m.overlay.remove();
  if (!document.querySelector('#overlayRoot .overlay')) document.body.classList.remove('modal-open');
  if (!silent) {
    try { m.lastFocus?.focus?.({ preventScroll: true }); } catch { /* ignore */ }
    try { m.onClose?.(result); } catch (err) { console.error(err); }
  }
}

/**
 * 确认弹窗（Promise<boolean>）。
 * @param {{title:string, text?:string, confirmText?:string, cancelText?:string, danger?:boolean, html?:string}} opts
 */
export function confirmDialog({ title, text = '', html = '', confirmText = '确认', cancelText = '取消', danger = false }) {
  return new Promise((resolve) => {
    let settled = false;
    const done = (v) => { if (!settled) { settled = true; resolve(v); } };
    openModal({
      className: 'modal-sm',
      ariaLabel: title,
      html: `
        <div class="modal-head"><div><h2 class="modal-title">${esc(title)}</h2>${text ? `<p class="modal-sub">${esc(text)}</p>` : ''}</div><button type="button" class="icon-btn" data-modal-close aria-label="关闭">${icon('x')}</button></div>
        <div class="modal-body">${html || ''}</div>
        <div class="modal-foot">
          <button type="button" class="btn ghost" data-confirm="no">${esc(cancelText)}</button>
          <button type="button" class="btn ${danger ? 'danger' : 'primary'}" data-confirm="yes">${esc(confirmText)}</button>
        </div>`,
      initialFocus: '[data-confirm="no"]',
      onMount(dialog) {
        dialog.addEventListener('click', (ev) => {
          const t = ev.target.closest('[data-confirm], [data-modal-close]');
          if (!t) return;
          if (t.hasAttribute('data-modal-close') || t.dataset.confirm === 'no') { closeModal('no'); }
          else if (t.dataset.confirm === 'yes') closeModal('yes');
        });
      },
      onClose(result) { done(result === 'yes'); },
    });
    // Esc/遮罩关闭：onClose 收到 'escape'/'backdrop' → false
    setTimeout(() => { if (!modal) done(false); }, 0);
  });
}

// ---------------------------------------------------------------------------
// 错误文案 / 分析阶段
// ---------------------------------------------------------------------------

/** 是否「模型未配置」类错误（用于显示引导卡片）。 */
export function isModelConfigError(err) {
  return ['MODEL_NOT_CONFIGURED', 'EMBEDDING_NOT_CONFIGURED', 'IMAGE_MODEL_NOT_CONFIGURED'].includes(err?.code);
}

/** 把错误码翻译成用户可读的中文提示；保留后端 message 作为补充。 */
export function errorText(err) {
  const code = err?.code || '';
  const raw = String(err?.message || err || '操作失败');
  const map = {
    NETWORK_ERROR: '无法连接本地服务（127.0.0.1），请确认知鱼 DeepFin 正在运行后重试。',
    ABORTED: '请求已取消。',
    UNAUTHORIZED: '需要 API Token：请在本页输入令牌后再试。',
    MODEL_NOT_CONFIGURED: '文本模型尚未配置：请到「设置 → 模型 API」填写 DeepSeek API Key 后重试。',
    EMBEDDING_NOT_CONFIGURED: 'Embedding 尚未配置：可在「设置 → Embedding 与检索」填写，或改用本地关键词检索。',
    MODEL_AUTH_FAILED: '模型密钥无效或已过期，请到「设置 → 模型 API」检查 API Key。',
    MODEL_RATE_LIMITED: '模型请求过于频繁或额度不足，请稍后重试。',
    MODEL_TIMEOUT: '模型响应超时，请稍后重试。',
    MODEL_NETWORK_ERROR: '连接模型服务失败，请检查网络或 Base URL 后重试。',
    MODEL_BAD_RESPONSE: '模型返回内容无法解析，请重试（或换用更稳定的模型）。',
    VALIDATION_ERROR: raw || '请求参数不符合要求，请检查后重试。',
    AREA: raw,
  };
  if (map[code]) return map[code];
  return raw;
}

const STAGE_LABELS = {
  queued: '排队中', starting: '准备开始', waiting: '等待中', paused: '已暂停', finishing: '正在收尾',
  preparing: '拆解章节与场景', extracting: '提取文风与叙事特征', summarizing: '归因情节偏好与雷点',
  saving: '保存档案与报告', examples: '整理原文例句', embedding: '生成例句向量', updating_global: '更新「我的口味」',
  finalizing: '分析完成，正在收尾', global: '归纳全局口味', global_aggregating: '聚合单书口味报告', global_saving: '保存「我的口味」',
  global_llm: '模型归纳全局口味', done: '完成', auto_write: '自动连写',
};

/** 分析/重建任务阶段的中文名称。 */
export function stageLabel(stage) {
  return STAGE_LABELS[stage] || stage || '处理中';
}

/** 分析阶段步骤条（4 步） → 当前步骤索引 0..3。 */
export function analysisStepIndex(stage, progress = 0) {
  const p = Number(progress) || 0;
  if (stage === 'preparing' || stage === 'extracting') return 0;
  if (stage === 'summarizing' || stage === 'global_aggregating' || stage === 'global') return 2;
  if (['saving', 'examples', 'embedding', 'updating_global', 'global_saving', 'finalizing'].includes(stage)) return 3;
  return p < 30 ? 0 : p < 68 ? 1 : p < 90 ? 2 : 3;
}

/** 从 URL 提取路径用于安全外链（仅 http/https）。 */
export function safeExternalUrl(url) {
  try {
    const u = new URL(String(url));
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : '';
  } catch { return ''; }
}

/** 附件/数据目录不在 API 中暴露；关于页用通用路径说明。 */
export const DATA_DIR_LABEL = 'data/（项目根目录下，已 gitignore）';

/** 生成空状态卡片 HTML。 */
export function emptyState(iconName, title, text, actionHtml = '') {
  return `<div class="empty"><div class="empty-ic">${icon(iconName)}</div><h3>${esc(title)}</h3><p>${esc(text)}</p>${actionHtml}</div>`;
}
