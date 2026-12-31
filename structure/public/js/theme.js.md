# public/js/theme.js

## 职责
亮/暗主题管理：初始化、切换、持久化（localStorage）与 URL 参数优先；通过 `html[data-theme]` 驱动整套 CSS 变量；派发 `deepfin:theme` 事件供侧栏/设置页同步。

## 导出与签名
- `resolveInitialTheme(): 'light'|'dark'`：优先级 `?theme=light|dark`（写回 localStorage）> `localStorage['deepfin.theme']` > `'light'`（默认亮色）。
- `currentTheme(): 'light'|'dark'`：读取 `document.documentElement.dataset.theme`，缺省 light。
- `applyTheme(theme, {persist=true}={}): 'light'|'dark'`：规范化（非 dark 即 light）；设置 `data-theme`；`persist` 时写 `localStorage['deepfin.theme']`；更新 `<meta name="theme-color">`（light `#F6F8FB` / dark `#0F1113`）；在 `document` 上派发 `CustomEvent('deepfin:theme', {detail:{theme}})`。
- `toggleTheme(): 'light'|'dark'`：在亮/暗间切换并持久化。
- `initTheme(): 'light'|'dark'`：模块加载时立即调用（`app.js` 顶部），调用 `resolveInitialTheme()` 后 `applyTheme(t)`，返回最终主题。

## 调用方式 / 参数 / 返回
```js
import { initTheme, applyTheme, currentTheme, toggleTheme } from './theme.js';
initTheme();                       // app.js 启动
applyTheme('dark', { persist: true });   // 侧栏/设置页按钮
document.addEventListener('deepfin:theme', () => syncThemeButtons());
```

## 依赖
DOM（`document.documentElement`、`<meta name="theme-color">`）、`localStorage`、`window.location.search`；无其他模块依赖。被 `app.js`、`pages/settings.js` 使用。

## 数据流
启动：URL `?theme=` 或 localStorage → `<html data-theme>` + meta theme-color → CSS 变量全面切换 → 事件通知 UI 按钮高亮。切换：按钮 → `applyTheme` → localStorage → 事件 → 侧栏/设置页同步。`?theme=dark` 会写回 localStorage（测试已验证）。

## 示例
```js
// URL: http://127.0.0.1:8787/?theme=dark#/taste
// → data-theme="dark"，localStorage['deepfin.theme'] = 'dark'
```

## 限制 / 备注
- 不跟随系统 `prefers-color-scheme`（产品要求默认亮色，由用户一键切换）。
- Electron 窗口首帧背景色固定为亮色（`main.cjs` 的 BrowserWindow `backgroundColor`），页面加载后按存储主题切换。
- 设置页外观切换同时以 `PUT /settings {theme}` 尽力同步到服务端（失败不阻塞界面，仅本地持久化生效）。

## v0.2.0 阶段 1 增补
### 职责增补（v0.2.0 重写）
- 支持偏好 `light|dark|system`，实际外观写入 `document.documentElement.dataset.theme`（light/dark），偏好写入 `dataset.themePreference`；`deepfin:theme` 事件 detail 为 `{theme: 实际外观, preference}`。服务端 `settings.theme` 为权威，localStorage(`deepfin.theme`) 仅首帧缓存。
### 导出与签名
- `resolveInitialTheme() -> 'light'|'dark'|'system'`（URL `?theme=` 优先，其次缓存，默认 light）
- `resolveEffectiveTheme(pref=preference) -> 'light'|'dark'`（system 用 matchMedia）
- `initTheme() -> preference`（绑定 matchMedia change 监听；首帧 paint 不 PUT）
- `currentTheme() -> 'light'|'dark'`（实际外观）；`currentThemePreference() -> 'light'|'dark'|'system'`
- `applyTheme(theme, {persist=true, syncServer=true}={}) -> 'light'|'dark'`：设 dataset/localStorage/meta、通知 `window.deepfinDesktop.notifyTheme({preference,theme})`、派发事件、`syncServer` 时 `api.put('/settings',{theme:preference})`（失败 console.warn）
- `toggleTheme() -> 实际外观`：按当前实际外观切到另一个并设为显式偏好
- `hydrateThemeFromServer() -> Promise<实际外观>`：若 URL 带 `?theme=` 则 apply + PUT 写回；否则 GET /settings → `syncThemeFromServer`；失败保留缓存。
- `syncThemeFromServer(settings) -> Promise<实际外观>`：可用值且与偏好不同则 paint（persist，不 PUT）；否则修复实际外观。
### 依赖/数据流
- 新增静态导入 `./api.js`（PUT/GET /settings）；被 `public/js/app.js`、`pages/settings.js` 使用；Electron preload 的 notifyTheme 可选。
### 示例
```js
applyTheme('system'); // dataset.themePreference=system，实际 dataset.theme 跟随系统并自动保存
hydrateThemeFromServer(); // 启动后以服务端 settings.theme 校准
```
### 限制
- SSR/无 matchMedia 时 system 视为 light；localStorage 不可用时仅内存；`?theme=` 会写回服务端。

