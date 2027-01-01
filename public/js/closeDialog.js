/**
 * 知鱼 DeepFin · 关闭提示框（v0.4.2，仅 Electron 桌面壳）
 *
 * 职责：订阅主进程 close:request（关闭被拦截时发来），在应用内用与现有 modal 一致的样式展示
 * 「关闭 / 最小化到任务栏 / 取消」提示；有进行中任务时列出任务，用户选「关闭应用」后由主进程再发
 * confirm 阶段，二次确认「仍要关闭」。所有选择通过 preload 的 respondClose 回传；Esc / 点遮罩 / 取消
 * 均视为留在应用。独立于 ui.js 的单模态栈（不替换用户当前打开的导入/编辑弹窗）。
 */
import { esc } from './ui.js';

let root = null;
let current = null;
let busy = false;
let keyHandler = null;
let lastFocus = null;

function ensureRoot() {
  if (root && root.isConnected) return root;
  root = document.getElementById('closeDialogRoot');
  if (!root) {
    root = document.createElement('div');
    root.id = 'closeDialogRoot';
    document.body.appendChild(root);
  }
  return root;
}

function teardown() {
  if (keyHandler) { document.removeEventListener('keydown', keyHandler, true); keyHandler = null; }
  if (root) root.innerHTML = '';
  current = null;
  busy = false;
  try { if (lastFocus && lastFocus.isConnected) lastFocus.focus(); } catch { /* ignore */ }
  lastFocus = null;
}

function setBusy(on) {
  busy = Boolean(on);
  if (!root) return;
  for (const btn of root.querySelectorAll('[data-close-choice]')) btn.disabled = busy;
}

function respond(choice) {
  if (!current || busy) return;
  const desk = window.deepfinDesktop;
  if (!desk || typeof desk.respondClose !== 'function') return;
  busy = true;
  setBusy(true);
  try { desk.respondClose({ choice }); } catch { /* ignore */ }
  if (choice === 'minimize' || choice === 'cancel') { teardown(); return; }
  // choice === 'close'：主进程会直接关窗（无任务）或立刻发回 confirm 阶段；若渲染层不可用则 1.5s 后回退原生对话框。
  // 这里短暂禁用防连点，并在 700ms 后恢复，避免主进程已回退原生对话框时界面卡死。
  setTimeout(() => {
    if (current && busy) { busy = false; setBusy(false); }
  }, 700);
}

function tasksHtml(payload) {
  const tasks = Array.isArray(payload.tasks) ? payload.tasks : [];
  if (!tasks.length) return '';
  const rows = tasks.map((t) => {
    const st = t.status === 'queued' ? '排队中' : `进行中 ${Math.max(0, Math.min(100, Math.round(Number(t.progress) || 0)))}%`;
    return `<li class="cd-task"><span class="cd-task-label">${esc(t.label || '后台任务')}</span>${t.title ? `<span class="cd-task-title">《${esc(t.title)}》</span>` : ''}<span class="cd-task-state">${esc(st)}</span></li>`;
  }).join('');
  const hidden = Number(payload.hiddenCount) > 0 ? `<li class="cd-task cd-task-more">另有 ${Number(payload.hiddenCount)} 个任务…</li>` : '';
  const count = Number(payload.count) || tasks.length;
  return `<div class="cd-tasks"><div class="cd-tasks-title">${payload.stage === 'confirm' ? '以下任务将被中断：' : `还有 ${count} 个任务正在进行：`}</div><ul class="cd-task-list">${rows}${hidden}</ul></div>`;
}

function render(payload) {
  const stage = payload?.stage === 'confirm' ? 'confirm' : 'prompt';
  const data = { ...payload, stage, buttons: Array.isArray(payload?.buttons) ? payload.buttons : [], tasks: Array.isArray(payload?.tasks) ? payload.tasks : [] };
  current = data;
  busy = false;
  const host = ensureRoot();
  const buttons = data.buttons.map((b) => `<button type="button" class="btn ${esc(b.tone || 'ghost')}" data-close-choice="${esc(b.id)}">${esc(b.label)}</button>`).join('');
  host.innerHTML = `<div class="overlay cd-overlay" data-close-overlay>
    <section class="cd-box ${stage === 'confirm' ? 'is-confirm' : ''}" role="alertdialog" aria-modal="true" aria-labelledby="closeDialogTitle" aria-describedby="closeDialogDesc">
      <div class="cd-head">
        <span class="cd-ic" aria-hidden="true">${data.stage === 'confirm' ? '!' : '×'}</span>
        <div class="cd-head-main">
          <h2 class="cd-title" id="closeDialogTitle">${esc(data.title || '关闭知鱼 DeepFin？')}</h2>
          <div class="cd-message" id="closeDialogDesc">${esc(data.message || '')}</div>
        </div>
      </div>
      ${tasksHtml(data)}
      <p class="cd-desc">${esc(data.description || '')}</p>
      <div class="cd-actions">${buttons}</div>
      <p class="cd-note">按 Esc 可取消并回到应用。</p>
    </section>
  </div>`;
  const overlay = host.querySelector('[data-close-overlay]');
  overlay.addEventListener('click', (ev) => {
    if (ev.target === overlay) { ev.preventDefault(); respond('cancel'); return; }
    const btn = ev.target.closest('[data-close-choice]');
    if (btn && !btn.disabled) respond(btn.dataset.closeChoice);
  });
  if (keyHandler) document.removeEventListener('keydown', keyHandler, true);
  keyHandler = (ev) => {
    if (!current) return;
    if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); respond('cancel'); return; }
    if (ev.key === 'Tab') {
      const list = Array.from(host.querySelectorAll('[data-close-choice]:not(:disabled)'));
      if (!list.length) { ev.preventDefault(); return; }
      const idx = list.indexOf(document.activeElement);
      if (ev.shiftKey && idx <= 0) { ev.preventDefault(); list[list.length - 1].focus(); }
      else if (!ev.shiftKey && (idx === -1 || idx === list.length - 1)) { ev.preventDefault(); list[0].focus(); }
    }
  };
  document.addEventListener('keydown', keyHandler, true);
  // 默认聚焦安全选项「最小化到任务栏」
  const prefer = host.querySelector('[data-close-choice="minimize"]') || host.querySelector('[data-close-choice]');
  try { prefer?.focus(); } catch { /* ignore */ }
  // v0.5.0：弹窗已在屏幕上显示 → 立即 ack，主进程取消 1.5s 原生回退定时器（避免双弹）。
  try { window.deepfinDesktop?.ackCloseRequest?.({ requestId: data.requestId }); } catch { /* ignore */ }
}

/** 初始化（仅桌面壳）：订阅主进程关闭提示请求；重复调用幂等。 */
export function initCloseDialog() {
  const desk = window.deepfinDesktop;
  if (!desk || typeof desk.onCloseRequest !== 'function') return;
  if (window.__deepfinCloseDialogInit) return;
  window.__deepfinCloseDialogInit = true;
  desk.onCloseRequest((payload) => {
    if (!payload || typeof payload !== 'object') return;
    if (!current) lastFocus = document.activeElement;
    render(payload);
  });
  try {
    desk.onCloseDismiss?.((payload) => {
      if (!current) return;
      // 只收起对应请求的弹窗，避免上一轮迟到的 dismiss 误关新提示框
      if (payload?.requestId && current.requestId && payload.requestId !== current.requestId) return;
      teardown();
    });
  } catch { /* ignore */ }
}
