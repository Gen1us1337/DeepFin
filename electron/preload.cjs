/**
 * 最小 preload（contextIsolation:true + sandbox:true）：
 * 只暴露只读的 window.deepfinDesktop 运行标志，不暴露 Node API / ipc / require。
 * 前端不依赖它也能在浏览器中运行（按需显示「桌面版」提示）。
 */
const { contextBridge } = require('electron');

contextBridge.exposeInMainWorld('deepfinDesktop', Object.freeze({
  isDesktop: true,
  platform: process.platform,
  electron: process.versions.electron,
}));
