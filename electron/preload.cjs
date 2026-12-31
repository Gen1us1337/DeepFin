/**
 * 最小 preload（contextIsolation:true + sandbox:true）：
 * 暴露只读运行标志 + 最小窗口控制（最小化/最大化还原/关闭 + 状态订阅）+ 主题通知（仅给主进程同步 nativeTheme）。
 * 不暴露 Node API / 任意 ipc / require；前端在浏览器中也能运行（window.deepfinDesktop 不存在）。
 */
const { contextBridge, ipcRenderer } = require('electron');

// 首帧前标记桌面壳（让透明背景尽早生效，减少圆角窗口启动时白底闪烁；不依赖页面脚本）
try { document.documentElement.classList.add('has-desktop-shell'); } catch { /* ignore */ }
try { window.addEventListener('DOMContentLoaded', () => { try { document.documentElement.classList.add('has-desktop-shell'); } catch { /* ignore */ } }); } catch { /* ignore */ }

contextBridge.exposeInMainWorld('deepfinDesktop', Object.freeze({
  isDesktop: true,
  platform: process.platform,
  electron: process.versions.electron,
  minimize: () => ipcRenderer.send('window:minimize'),
  toggleMaximize: () => ipcRenderer.send('window:toggle-maximize'),
  close: () => ipcRenderer.send('window:close'),
  onWindowState: (cb) => {
    if (typeof cb !== 'function') return () => {};
    const handler = (_event, state) => { try { cb(state); } catch { /* ignore */ } };
    ipcRenderer.on('window:state', handler);
    return () => ipcRenderer.removeListener('window:state', handler);
  },
  notifyTheme: (payload) => {
    if (!payload || typeof payload !== 'object') return;
    ipcRenderer.send('theme:changed', { preference: payload.preference, theme: payload.theme });
  },
}));
