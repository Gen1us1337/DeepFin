/**
 * 知鱼 DeepFin · 主题（亮色 E 清透冷白 / 暗色 F 现代深色）
 * 优先级：URL ?theme=light|dark（直接打开指定主题，并记入本机） > localStorage('deepfin.theme') > 'light'（默认亮色）。
 * 应用方式：document.documentElement.dataset.theme = 'light' | 'dark'；并更新 <meta name="theme-color">。
 * 切换时在 document 上派发 'deepfin:theme'（detail.theme），侧栏、设置页外观卡监听后刷新自身选中态。
 */
const KEY = 'deepfin.theme';
const VALID = ['light', 'dark'];

function readStored() {
  try {
    const v = localStorage.getItem(KEY);
    return VALID.includes(v) ? v : null;
  } catch { return null; }
}

function readUrlTheme() {
  try {
    const t = new URLSearchParams(window.location.search).get('theme');
    return VALID.includes(t) ? t : null;
  } catch { return null; }
}

/** 解析初始主题（URL ?theme= 优先；若来自 URL 则顺带写入 localStorage）。 */
export function resolveInitialTheme() {
  const fromUrl = readUrlTheme();
  if (fromUrl) {
    try { localStorage.setItem(KEY, fromUrl); } catch { /* ignore */ }
    return fromUrl;
  }
  return readStored() || 'light';
}

/** 当前生效主题。 */
export function currentTheme() {
  return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
}

/** 应用主题；persist=true 时写入 localStorage。 */
export function applyTheme(theme, { persist = true } = {}) {
  const next = VALID.includes(theme) ? theme : 'light';
  document.documentElement.dataset.theme = next;
  if (persist) { try { localStorage.setItem(KEY, next); } catch { /* ignore */ } }
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', next === 'dark' ? '#0F1113' : '#F6F8FB');
  document.dispatchEvent(new CustomEvent('deepfin:theme', { detail: { theme: next } }));
  return next;
}

/** 一键切换亮/暗。 */
export function toggleTheme() {
  return applyTheme(currentTheme() === 'dark' ? 'light' : 'dark');
}

/** 首次进入时调用（在渲染前尽量早地设置 data-theme，减少闪烁）。 */
export function initTheme() {
  const theme = resolveInitialTheme();
  document.documentElement.dataset.theme = theme;
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', theme === 'dark' ? '#0F1113' : '#F6F8FB');
  return theme;
}
