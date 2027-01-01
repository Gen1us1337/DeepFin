/**
 * 最小 preload（contextIsolation:true + sandbox:true）：
 * 暴露只读运行标志 + 最小窗口控制（最小化/最大化还原/关闭 + 状态订阅）+ 主题通知（仅给主进程同步 nativeTheme）
 * + v0.4.2 关闭提示框受控频道（onCloseRequest 订阅主进程 close:request / respondClose 回传选择）。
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
  // v0.4.2：主进程拦截关闭后发来提示框内容；渲染层用 respondClose 回传选择（仅白名单字段）
  onCloseRequest: (cb) => {
    if (typeof cb !== 'function') return () => {};
    const handler = (_event, payload) => { try { cb(payload); } catch { /* ignore */ } };
    ipcRenderer.on('close:request', handler);
    return () => ipcRenderer.removeListener('close:request', handler);
  },
  // 原生回退对话框完成（最小化/取消）后主进程通知渲染层收起可能残留的关闭提示框
  onCloseDismiss: (cb) => {
    if (typeof cb !== 'function') return () => {};
    const handler = (_event, payload) => { try { cb(payload); } catch { /* ignore */ } };
    ipcRenderer.on('close:dismiss', handler);
    return () => ipcRenderer.removeListener('close:dismiss', handler);
  },
  // v0.5.0：应用内关闭提示框真正显示后立即确认，主进程据此取消 1.5s 原生回退（避免双弹）
  ackCloseRequest: (payload) => {
    const requestId = payload && typeof payload.requestId === 'string' ? payload.requestId : '';
    ipcRenderer.send('close:ack', { requestId: requestId.slice(0, 120) });
  },
  respondClose: (payload) => {
    const choice = payload && typeof payload.choice === 'string' ? payload.choice : 'cancel';
    if (!['minimize', 'close', 'cancel'].includes(choice)) return;
    ipcRenderer.send('close:respond', { choice, confirm: payload?.confirm === true });
  },
  // v0.4.2：导出/下载统一走主进程原生保存对话框（data 为 ArrayBuffer；只传受控字段）
  saveFile: (payload) => {
    const data = payload && payload.data;
    if (!(data instanceof ArrayBuffer) && !ArrayBuffer.isView(data)) return Promise.resolve({ saved: false, error: '文件内容无效' });
    const filters = Array.isArray(payload?.filters)
      ? payload.filters.map((f) => ({ name: f?.name, extensions: Array.isArray(f?.extensions) ? f.extensions : [] }))
      : [];
    return ipcRenderer.invoke('file:save', {
      suggestedName: typeof payload?.suggestedName === 'string' ? payload.suggestedName : '',
      filters,
      data,
    });
  },
}));
