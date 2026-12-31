/**
 * 知鱼 DeepFin · 主题（亮色 E 清透冷白 / 暗色 F 现代深色 / 跟随系统）
 *
 * 权威来源：服务端 settings.theme（light | dark | system）。
 * - 启动先用 localStorage 缓存（deepfin.theme）首帧防闪；随后 app.js 调 hydrateThemeFromServer() 以服务端为准同步。
 * - 任意切换（侧栏、外观卡片）立即 applyTheme()：更新 dataset.theme（实际外观）、localStorage 缓存、Electron 标题栏通知，
 *   并自动 PUT /settings {theme}（无保存按钮）；保存失败不影响本地显示，但下次启动仍以服务端为准。
 * - system：使用 matchMedia('(prefers-color-scheme: dark)') 实时跟随系统，并监听变化重新应用。
 * - URL ?theme=light|dark|system：直接打开指定主题（作为首帧偏好）并同步到服务端。
 * - 事件：document 上 'deepfin:theme'，detail = { theme: 实际外观 'light'|'dark', preference: 设置值 'light'|'dark'|'system' }。
 */
import * as api from './api.js';

const KEY = 'deepfin.theme';
const VALID = ['light', 'dark', 'system'];

let preference = 'light';
let mediaQuery = null;
let mediaBound = false;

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

function systemPrefersDark() {
  try { return Boolean(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches); } catch { return false; }
}

/** 把偏好解析为实际外观（system → 当前系统外观）。 */
export function resolveEffectiveTheme(pref = preference) {
  if (pref === 'dark') return 'dark';
  if (pref === 'system') return systemPrefersDark() ? 'dark' : 'light';
  return 'light';
}

function bindMedia() {
  if (mediaBound) return;
  try {
    mediaQuery = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;
    if (!mediaQuery) return;
    const onChange = () => { if (preference === 'system') paint({ persist: true, syncServer: false }); };
    if (typeof mediaQuery.addEventListener === 'function') mediaQuery.addEventListener('change', onChange);
    else if (typeof mediaQuery.addListener === 'function') mediaQuery.addListener(onChange);
    mediaBound = true;
  } catch { /* ignore */ }
}

function paint({ persist = true, syncServer = false } = {}) {
  const actual = resolveEffectiveTheme(preference);
  document.documentElement.dataset.theme = actual;
  document.documentElement.dataset.themePreference = preference;
  if (persist) { try { localStorage.setItem(KEY, preference); } catch { /* ignore */ } }
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', actual === 'dark' ? '#0F1113' : '#F6F8FB');
  try { window.deepfinDesktop?.notifyTheme?.({ preference, theme: actual }); } catch { /* ignore */ }
  try {
    document.dispatchEvent(new CustomEvent('deepfin:theme', { detail: { theme: actual, preference } }));
  } catch { /* ignore */ }
  if (syncServer) {
    try {
      const p = api.put('/settings', { theme: preference });
      if (p && typeof p.catch === 'function') p.catch((err) => console.warn('主题保存失败（下次启动可能仍为旧主题）', err?.message || err));
    } catch { /* ignore */ }
  }
  return actual;
}

/** 解析初始偏好（URL ?theme= 优先；否则 localStorage 缓存；默认 light）。 */
export function resolveInitialTheme() {
  const fromUrl = readUrlTheme();
  if (fromUrl) return fromUrl;
  return readStored() || 'light';
}

/** 当前实际生效外观：'light' | 'dark'。 */
export function currentTheme() {
  return document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light';
}

/** 当前主题偏好：'light' | 'dark' | 'system'。 */
export function currentThemePreference() {
  return VALID.includes(preference) ? preference : 'light';
}

/**
 * 应用主题偏好并自动保存到服务端（theme 参数为偏好：light / dark / system）。
 * @param {'light'|'dark'|'system'} theme
 * @param {{persist?:boolean, syncServer?:boolean}} [opts]
 * @returns {'light'|'dark'} 实际外观
 */
export function applyTheme(theme, { persist = true, syncServer = true } = {}) {
  preference = VALID.includes(theme) ? theme : 'light';
  return paint({ persist, syncServer });
}

/** 一键在亮/暗间切换；若当前为 system，按当前实际外观切到另一个（变为显式偏好）。 */
export function toggleTheme() {
  const next = currentTheme() === 'dark' ? 'light' : 'dark';
  return applyTheme(next, { persist: true, syncServer: true });
}

/** 首次进入时调用（在渲染前尽量早地设置 data-theme，减少闪烁）。 */
export function initTheme() {
  const fromUrl = readUrlTheme();
  preference = fromUrl || readStored() || 'light';
  bindMedia();
  paint({ persist: Boolean(fromUrl), syncServer: false });
  return preference;
}

/**
 * 启动后从服务端 settings.theme 同步（以服务端为准）。
 * 若本次 URL 显式带 ?theme=，则把该偏好写回服务端并采用它（直接打开指定主题）。
 */
export async function hydrateThemeFromServer() {
  const urlTheme = readUrlTheme();
  if (urlTheme) {
    applyTheme(urlTheme, { persist: true, syncServer: true });
    return currentTheme();
  }
  try {
    const data = await api.get('/settings');
    await syncThemeFromServer(data?.settings);
  } catch { /* 离线/鉴权失败时保持本地缓存显示；进入设置页后仍可重新保存 */ }
  return currentTheme();
}

/** 用服务端 settings.theme 校准本地偏好；不再次 PUT（避免启动回写）。 */
export async function syncThemeFromServer(settings) {
  const serverPref = settings?.theme;
  if (!VALID.includes(serverPref)) return currentTheme();
  if (serverPref !== preference) {
    preference = serverPref;
    paint({ persist: true, syncServer: false });
  } else if (document.documentElement.dataset.theme !== resolveEffectiveTheme(preference)) {
    paint({ persist: true, syncServer: false });
  }
  return currentTheme();
}
