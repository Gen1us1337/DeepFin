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
