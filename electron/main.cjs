/**
 * 知鱼 DeepFin · Electron 桌面外壳（CommonJS）
 *
 * 职责：
 *  - 单实例锁；同一进程内启动现有后端（动态 import ESM src/app.js），只监听 127.0.0.1；
 *    端口优先 8787（或 settings.server.port），被占用时自动改用系统分配的空闲端口；
 *  - BrowserWindow 默认 1100×720（最小 1100×720；屏幕工作区放不下时按工作区夹取并居中；不持久化窗口 bounds，
 *    自动隐藏菜单栏，contextIsolation:true、nodeIntegration:false、sandbox:true，最小 preload：仅暴露 window.deepfinDesktop 受控接口）；
 *  - 关闭拦截（v0.4.2）：标题栏 × / Alt+F4 / 系统关闭都先在渲染层弹出应用内关闭提示框（最小化到任务栏 / 关闭应用 / 取消）；
 *    有进行中后台任务（queued/running）时列出任务名并在用户选「关闭应用」时二次确认；渲染层 1.5s 未应答则回退原生对话框；
 *  - 数据目录：打包版默认 %APPDATA%\DeepFin\data（app.getPath('userData')/data；userData 固定到 %APPDATA%\DeepFin）；
 *    开发模式默认项目根 data/；环境变量 DEEPFIN_DATA_DIR 可覆盖（测试/便携用途）。绝不打包或读取 .env.local（打包版）；
 *  - 外部链接（target=_blank / window.open）仅 http/https 交给系统浏览器（shell.openExternal），禁止应用内新窗口与外部导航；
 *  - 退出时优雅关闭后端（关闭 SSE/HTTP 监听并释放端口），单实例二次启动聚焦已有窗口。
 */
const { app, BrowserWindow, shell, Menu, dialog, session, ipcMain, nativeTheme, screen } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const { pathToFileURL } = require('node:url');
const { collectActiveTasks, buildClosePrompt, nextCloseAction, fitWindowBounds, CloseGate } = require('./closeFlow.cjs');
const { sanitizeFileName, sanitizeFilters, toBuffer, pickDefaultDir, writeExportFile } = require('./saveFlow.cjs');

// ---------------------------------------------------------------------------
// 可写目录解析（必须在 app ready 之前设置 userData，Chromium 单实例锁/缓存也在这里）：
//  - 便携版（electron-builder portable，会注入 PORTABLE_EXECUTABLE_DIR = 真实 exe 所在目录）：
//      数据目录 = <exe 所在目录>\data，Chromium userData = <exe 所在目录>\.deepfin-runtime（真正做到绿色便携、随 exe 走）
//  - 安装版（NSIS）：数据目录 = %APPDATA%\DeepFin\data，userData = %APPDATA%\DeepFin（卸载不删数据）
//  - 开发模式（npm run desktop）：数据目录 = <项目根>\data，userData = <项目根>\.deepfin-userdata
//  - 环境变量覆盖（测试/高级用户）：DEEPFIN_DATA_DIR 指定数据目录；DEEPFIN_USER_DATA_DIR 可另指定 userData
// ---------------------------------------------------------------------------
const PORTABLE_DIR = String(process.env.PORTABLE_EXECUTABLE_DIR || '').trim() ? path.resolve(process.env.PORTABLE_EXECUTABLE_DIR) : '';
const DATA_OVERRIDE = String(process.env.DEEPFIN_DATA_DIR || '').trim() ? path.resolve(process.env.DEEPFIN_DATA_DIR) : '';
const USER_DATA_OVERRIDE = String(process.env.DEEPFIN_USER_DATA_DIR || '').trim() ? path.resolve(process.env.DEEPFIN_USER_DATA_DIR) : '';
let USER_DATA_DIR = '';
try {
  if (USER_DATA_OVERRIDE) USER_DATA_DIR = USER_DATA_OVERRIDE;
  else if (!app.isPackaged && !DATA_OVERRIDE) USER_DATA_DIR = path.join(app.getAppPath(), '.deepfin-userdata');
  else if (PORTABLE_DIR) USER_DATA_DIR = path.join(PORTABLE_DIR, '.deepfin-runtime');
  else if (DATA_OVERRIDE) USER_DATA_DIR = path.join(path.dirname(DATA_OVERRIDE), '.deepfin-userdata');
  else USER_DATA_DIR = path.join(app.getPath('appData'), 'DeepFin');
  fs.mkdirSync(USER_DATA_DIR, { recursive: true });
  app.setPath('userData', USER_DATA_DIR);
} catch { /* 目录创建/设置失败时保持 Electron 默认 userData，后续启动错误会写入日志并提示 */ }
// 启动诊断日志（userData/desktop-startup.log；仅记录路径与错误，不含密钥/正文）；同时输出到 stderr 供开发/自测查看
function logStartup(message) {
  try {
    const line = `[${new Date().toISOString()}] ${message}\n`;
    fs.appendFileSync(path.join(app.getPath('userData'), 'desktop-startup.log'), line);
    if (!app.isPackaged) process.stderr.write(`[DeepFin] ${message}\n`);
  } catch { /* ignore */ }
}

// 沙箱兼容性：Chromium 渲染进程沙箱在部分环境（如 Windows Server 2019 / 无交互桌面会话 / 受限容器）无法初始化，
// 表现为创建窗口时进程直接崩溃。Windows 10 2004（build 19041）之前的内核默认关闭 Chromium 沙箱；
// 正常 Windows 10 22H2 / Windows 11 保持沙箱开启。可用 DEEPFIN_NO_SANDBOX=1 强制关闭、DEEPFIN_FORCE_SANDBOX=1 强制保持开启。
try {
  const winBuild = process.platform === 'win32' ? Number(String(os.release()).split('.')[2] || 0) : 0;
  const legacyWindows = process.platform === 'win32' && winBuild > 0 && winBuild < 19041;
  const disableSandbox = process.env.DEEPFIN_FORCE_SANDBOX !== '1' && (process.env.DEEPFIN_NO_SANDBOX === '1' || legacyWindows);
  if (disableSandbox) {
    app.commandLine.appendSwitch('no-sandbox');
    app.commandLine.appendSwitch('disable-gpu-sandbox');
  }
  logStartup(`sandbox policy: disableSandbox=${disableSandbox} legacyWindows=${legacyWindows} winBuild=${winBuild}`);
} catch { /* ignore */ }

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  let mainWindow = null;
  let backend = null;
  let backendInfo = null;
  let quitting = false;
  let startupError = null;
  // v0.4.2 关闭流程状态
  let allowClose = false;
  let closePending = null; // { win, stage:'prompt'|'confirm', tasks:[], mode:'renderer'|'native', requestId, acked }
  let closeSeq = 0;
  const CLOSE_RENDERER_TIMEOUT_MS = 1500;
  // v0.5.0：关闭提示框应答闸门——渲染层显示后立即 ack（close:ack）取消 1.5s 原生回退，避免双弹。
  const closeGate = new CloseGate({
    timeoutMs: CLOSE_RENDERER_TIMEOUT_MS,
    onFallback: (requestId) => {
      const pending = closePending;
      if (!pending || pending.requestId !== requestId || pending.mode !== 'renderer') return;
      pending.mode = 'native';
      logStartup(`[close] renderer ack timeout; native fallback requestId=${requestId}`);
      void runNativeCloseFlow(pending);
    },
  });
  const DEFAULT_WINDOW = Object.freeze({ width: 1100, height: 720, minWidth: 1100, minHeight: 720 });

  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });

  /** 开发模式读取项目根 .env.local（简单 KEY=VALUE 解析；打包版不读取、也不包含该文件）。 */
  function readDevEnv(projectRoot) {
    const env = {};
    try {
      const text = fs.readFileSync(path.join(projectRoot, '.env.local'), 'utf8');
      for (const rawLine of text.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line || line.startsWith('#')) continue;
        const eq = line.indexOf('=');
        if (eq <= 0) continue;
        let key = line.slice(0, eq).trim();
        if (key.startsWith('export ')) key = key.slice(7).trim();
        let val = line.slice(eq + 1).trim();
        if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) val = val.slice(1, -1);
        if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) env[key] = val;
      }
    } catch { /* 开发模式没有 .env.local 时使用空环境层（可在设置页配置） */ }
    return env;
  }

  function resolveBackendRoots() {
    const appRoot = app.getAppPath(); // 打包版：…/resources/app.asar；开发模式：项目根
    if (!app.isPackaged) return { rootDir: appRoot };
    const unpacked = appRoot.endsWith('app.asar') ? `${appRoot}.unpacked` : appRoot;
    // electron-builder 的 asarUnpack 把 src/public/examples/package.json 放到 app.asar.unpacked（真实磁盘路径，ESM 可直接 import）
    if (fs.existsSync(path.join(unpacked, 'src', 'app.js'))) return { rootDir: unpacked };
    return { rootDir: appRoot };
  }

  async function startBackend() {
    const roots = resolveBackendRoots();
    logStartup(`startBackend begin: appRoot=${app.getAppPath()} packaged=${app.isPackaged} rootDir=${roots.rootDir} userData=${app.getPath('userData')}`);
    const { rootDir } = roots;
    const projectRoot = app.isPackaged ? rootDir : app.getAppPath();
    const entry = path.join(rootDir, 'src', 'app.js');
    const { createApp } = await import(pathToFileURL(entry).href);

    const env = app.isPackaged ? {} : readDevEnv(projectRoot);
    // 仅把少量运行期开关透传给后端环境层（测试/便携）；不透传密钥类变量到打包版
    for (const key of ['DEEPFIN_DISABLE_UPDATE_CHECK', 'DEEPFIN_UPDATE_RELEASES_URL', 'DEEPFIN_LOG_LEVEL', 'PORT']) {
      if (process.env[key] !== undefined) env[key] = process.env[key];
    }
    const dataDir = DATA_OVERRIDE
      ? DATA_OVERRIDE
      : (app.isPackaged
        ? (PORTABLE_DIR ? path.join(PORTABLE_DIR, 'data') : path.join(app.getPath('userData'), 'data'))
        : path.join(projectRoot, 'data'));

    backend = await createApp({
      rootDir,
      dataDir,
      publicDir: path.join(rootDir, 'public'),
      env,
    });
    let info;
    try {
      info = await backend.start({ host: '127.0.0.1' }); // 优先 settings.server.port（默认 8787）
    } catch (err) {
      if (err && err.code === 'EADDRINUSE') {
        // 端口被占用：换系统分配的空闲端口（仍只监听 127.0.0.1）
        info = await backend.start({ port: 0, host: '127.0.0.1' });
      } else {
        throw err;
      }
    }
    let themePreference = 'light';
    try { themePreference = String(backend?.services?.settings?.getEffective?.()?.theme || 'light'); } catch { /* ignore */ }
    if (!['light', 'dark', 'system'].includes(themePreference)) themePreference = 'light';
    backendInfo = { url: info.url, port: info.port, dataDir, packaged: app.isPackaged, portableMode: Boolean(PORTABLE_DIR), portableDir: PORTABLE_DIR || null, userDataDir: app.getPath('userData'), rootDir, themePreference };
    logStartup(`backend started: url=${info.url} port=${info.port} dataDir=${dataDir} portable=${Boolean(PORTABLE_DIR)}`);
    try {
      // 写入运行信息供本机排障/桌面自测读取（不含任何密钥）
      await fsp.writeFile(path.join(app.getPath('userData'), 'desktop-runtime.json'), JSON.stringify({ ...backendInfo, pid: process.pid, startedAt: new Date().toISOString() }, null, 2));
    } catch { /* ignore */ }
    return backendInfo;
  }

  function isLocalUrl(raw) {
    try {
      const u = new URL(raw);
      if (u.protocol !== 'http:') return false;
      const port = backendInfo?.port;
      return (u.hostname === '127.0.0.1' || u.hostname === 'localhost') && (!port || Number(u.port) === port);
    } catch { return false; }
  }

  function openExternalSafe(raw) {
    try {
      const u = new URL(raw);
      if (u.protocol === 'https:' || u.protocol === 'http:') { shell.openExternal(u.href).catch(() => {}); return true; }
    } catch { /* ignore */ }
    return false;
  }

  // ---------------------------------------------------------------------------
  // v0.4.2：关闭提示框（应用内样式化弹窗 + 1.5s 未应答回退原生对话框）
  //  - 标题栏 × 走 window:close → win.close() → 'close' 事件统一拦截（Alt+F4 / 系统关闭同路径）
  //  - 渲染层回传 choice = minimize | close | cancel；有活跃任务且首次选 close → 再发 confirm 阶段
  //  - 确认关闭后 allowClose=true 再 win.close()，避免再次拦截与递归
  // ---------------------------------------------------------------------------
  function activeTasksSnapshot() {
    try {
      const res = backend?.services?.tasks?.list?.({ limit: 200 });
      return res ? collectActiveTasks(res) : [];
    } catch { return []; }
  }

  function clearClosePending() {
    try { closeGate.finish(); } catch { /* ignore */ }
    closePending = null;
  }

  function approveAndClose(win) {
    clearClosePending();
    allowClose = true;
    try {
      if (win && !win.isDestroyed()) win.close();
      else app.quit();
    } catch { try { app.quit(); } catch { /* ignore */ } }
  }

  function nativeClosePrompt(win, stage, tasks) {
    return new Promise((resolve) => {
      const payload = buildClosePrompt({ stage, tasks });
      const buttons = payload.buttons.map((b) => b.label);
      const defaultId = Math.max(0, payload.buttons.findIndex((b) => b.id === payload.defaultChoice));
      const cancelId = Math.max(0, payload.buttons.findIndex((b) => b.id === payload.cancelChoice));
      const lines = [];
      if (payload.count > 0) {
        if (stage === 'prompt') lines.push(payload.message);
        for (const t of payload.tasks) {
          const st = t.status === 'queued' ? '排队中' : `进行中 ${t.progress}%`;
          lines.push(`· ${t.label}${t.title ? `《${t.title}》` : ''}（${st}）`);
        }
        if (payload.hiddenCount > 0) lines.push(`· 另有 ${payload.hiddenCount} 个任务…`);
        lines.push('');
      }
      lines.push(payload.description);
      const opts = {
        type: stage === 'confirm' ? 'warning' : 'question',
        title: '知鱼 DeepFin',
        message: payload.title,
        detail: lines.join('\n'),
        buttons,
        defaultId,
        cancelId,
        noLink: true,
      };
      const show = (!win || win.isDestroyed()) ? dialog.showMessageBox(opts) : dialog.showMessageBox(win, opts);
      Promise.resolve(show).then(({ response }) => {
        const picked = payload.buttons[Number(response)] || payload.buttons[cancelId] || { id: 'cancel' };
        resolve(picked.id || 'cancel');
      }).catch(() => resolve('cancel'));
    });
  }

  async function runNativeCloseFlow(pending) {
    try {
      while (closePending === pending) {
        const choice = await nativeClosePrompt(pending.win, pending.stage, pending.tasks);
        if (closePending !== pending) return;
        const action = nextCloseAction({ stage: pending.stage, choice, hasActiveTasks: pending.tasks.length > 0 });
        if (action === 'minimize') { clearClosePending(); dismissRendererCloseDialog(pending.win, pending.requestId); try { if (pending.win && !pending.win.isDestroyed()) pending.win.minimize(); } catch { /* ignore */ } return; }
        if (action === 'cancel') { clearClosePending(); dismissRendererCloseDialog(pending.win, pending.requestId); return; }
        if (action === 'confirm') { pending.stage = 'confirm'; continue; }
        approveAndClose(pending.win);
        return;
      }
    } catch { clearClosePending(); }
  }

  function dismissRendererCloseDialog(win, requestId) {
    try {
      if (win && !win.isDestroyed() && win.webContents && !win.webContents.isDestroyed()) win.webContents.send('close:dismiss', { requestId: requestId || null });
    } catch { /* ignore */ }
  }

  function sendCloseRequestToRenderer(pending) {
    const win = pending.win;
    const payload = { ...buildClosePrompt({ stage: pending.stage, tasks: pending.tasks }), requestId: pending.requestId };
    const fallbackNow = () => {
      if (closePending !== pending || pending.mode !== 'renderer') return;
      closeGate.finish();
      pending.mode = 'native';
      void runNativeCloseFlow(pending);
    };
    pending.mode = 'renderer';
    pending.acked = false;
    closeGate.begin(pending.requestId);
    try {
      const wc = win && !win.isDestroyed() ? win.webContents : null;
      if (!wc || wc.isDestroyed() || wc.isCrashed?.()) { fallbackNow(); return; }
      wc.send('close:request', payload);
    } catch { fallbackNow(); }
  }

  function requestClose(win) {
    if (!win || win.isDestroyed()) return;
    if (closePending) return; // 弹窗已打开/等待选择：防重复叠加，也不重开定时器
    const tasks = activeTasksSnapshot();
    closeSeq += 1;
    closePending = { win, stage: 'prompt', tasks, mode: 'renderer', requestId: `close_${Date.now().toString(36)}_${closeSeq}`, acked: false };
    try {
      if (win.isMinimized()) win.restore();
      if (!win.isVisible()) win.show();
      win.focus();
    } catch { /* ignore */ }
    sendCloseRequestToRenderer(closePending);
  }

  function createWindow() {
    // 主题来源：后端 settings.theme（light/dark/system）；窗口本身透明，页面根容器绘制主题背景与圆角，
    // nativeTheme.themeSource 同步给原生控件/滚动条；渲染层切换主题时通过 IPC 通知（见 theme:changed）。
    const pref = backendInfo?.themePreference || 'light';
    try { nativeTheme.themeSource = pref === 'system' ? 'system' : pref; } catch { /* ignore */ }
    // v0.4.2：默认 1100×720；按主屏工作区夹取并居中（不读取/保存窗口 bounds 持久化）
    let bounds = fitWindowBounds({ width: 1280, height: 800, x: 0, y: 0 }, DEFAULT_WINDOW);
    try {
      const disp = screen.getPrimaryDisplay();
      const area = disp?.workArea || { width: disp?.workAreaSize?.width || 1280, height: disp?.workAreaSize?.height || 800, x: 0, y: 0 };
      bounds = fitWindowBounds(area, DEFAULT_WINDOW);
    } catch { /* 无显示器信息时使用默认尺寸 */ }
    allowClose = false;
    clearClosePending();
    mainWindow = new BrowserWindow({
      x: bounds.x,
      y: bounds.y,
      width: bounds.width,
      height: bounds.height,
      minWidth: bounds.minWidth,
      minHeight: bounds.minHeight,
      show: false,
      frame: false, // 去白边：无边框 + 透明背景 + 根容器圆角（自绘标题栏）
      transparent: true,
      backgroundColor: '#00000000',
      roundedCorners: true,
      thickFrame: true,
      hasShadow: true,
      resizable: true,
      maximizable: true,
      minimizable: true,
      autoHideMenuBar: true,
      title: '知鱼 DeepFin',
      icon: path.join(__dirname, '..', 'build', 'icon.ico'),
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        spellcheck: false,
        webSecurity: true,
        preload: path.join(__dirname, 'preload.cjs'),
      },
    });
    Menu.setApplicationMenu(null);
    mainWindow.setMenuBarVisibility(false);
    const sendWindowState = () => {
      if (!mainWindow || mainWindow.isDestroyed()) return;
      try { mainWindow.webContents.send('window:state', { maximized: mainWindow.isMaximized() }); } catch { /* ignore */ }
    };
    mainWindow.on('maximize', sendWindowState);
    mainWindow.on('unmaximize', sendWindowState);
    mainWindow.on('restore', sendWindowState);
    mainWindow.webContents.on('did-finish-load', sendWindowState);
    mainWindow.once('ready-to-show', () => { try { mainWindow.show(); } catch { /* ignore */ } });
    // 禁止 window.open / 新窗口：仅 http/https 外部链接交给系统浏览器
    mainWindow.webContents.setWindowOpenHandler(({ url }) => {
      if (!isLocalUrl(url)) openExternalSafe(url);
      return { action: 'deny' };
    });
    // 禁止导航到应用外（允许应用自身 http://127.0.0.1:<port>/ 与 hash 路由）
    mainWindow.webContents.on('will-navigate', (event, url) => {
      if (!isLocalUrl(url)) {
        event.preventDefault();
        if (!url.startsWith('file:')) openExternalSafe(url);
      }
    });
    mainWindow.webContents.on('will-redirect', (event, url) => {
      if (!isLocalUrl(url)) { event.preventDefault(); openExternalSafe(url); }
    });
    mainWindow.webContents.on('did-fail-load', (_e, code, desc, url) => {
      if (code === -3) return; // 主动取消的导航
      startupError = `页面加载失败（${code} ${desc}）：${url}`;
    });
    // v0.4.2：拦截所有关闭入口（× / Alt+F4 / 系统关闭 / window.close()），先弹应用内提示框
    mainWindow.on('close', (event) => {
      if (allowClose) return;
      event.preventDefault();
      requestClose(mainWindow);
    });
    mainWindow.on('closed', () => {
      if (closePending && closePending.win === mainWindow) clearClosePending();
      mainWindow = null;
    });
    mainWindow.loadURL(backendInfo.url).catch((err) => { startupError = String(err?.message || err); });
  }

  // 自绘标题栏/主题 IPC：仅作用于发起请求的窗口；不暴露任意文件/命令能力
  ipcMain.on('window:minimize', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (win && !win.isDestroyed()) win.minimize();
  });
  ipcMain.on('window:toggle-maximize', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win || win.isDestroyed()) return;
    if (win.isMaximized()) win.unmaximize(); else win.maximize();
  });
  ipcMain.on('window:close', (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (win && !win.isDestroyed()) win.close(); // 统一走 'close' 拦截（弹提示框）
  });
  // v0.5.0：渲染层关闭提示框「已显示」确认（受控频道）。收到即取消 1.5s 原生回退定时器；
  // 若原生回退已弹出（迟到 ack）则通知渲染层收起应用内弹窗，保证同一时间只有一个提示框。
  ipcMain.on('close:ack', (event, payload) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win || (mainWindow && win !== mainWindow)) return;
    const requestId = payload && typeof payload.requestId === 'string' ? payload.requestId : null;
    const action = closeGate.ack(requestId);
    if (action === 'cancel-timer') {
      if (closePending && closePending.win === win) closePending.acked = true;
      logStartup(`[close] renderer ack received; fallback timer canceled requestId=${requestId}`);
    } else if (action === 'dismiss-renderer') {
      dismissRendererCloseDialog(win, requestId);
      logStartup(`[close] late ack requestId=${requestId}; renderer close dialog dismissed`);
    }
  });
  // v0.4.2：渲染层关闭提示框的选择回传（受控频道，仅当前待处理窗口有效）
  ipcMain.on('close:respond', (event, payload) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!closePending || closePending.win !== win || closePending.mode !== 'renderer') return;
    const pending = closePending;
    const choice = payload && typeof payload.choice === 'string' ? payload.choice : 'cancel';
    const action = nextCloseAction({ stage: pending.stage, choice, hasActiveTasks: pending.tasks.length > 0 });
    if (action === 'minimize') {
      clearClosePending();
      try { if (win && !win.isDestroyed()) win.minimize(); } catch { /* ignore */ }
      return;
    }
    if (action === 'cancel') { clearClosePending(); return; }
    if (action === 'confirm') {
      pending.stage = 'confirm';
      sendCloseRequestToRenderer(pending);
      return;
    }
    approveAndClose(win);
  });
  // v0.4.2：桌面原生保存（导出/下载统一管线）。渲染层只通过 preload saveFile 传入受控字段；
  // 环境变量 DEEPFIN_SAVE_DIR 仅用于自动化/自测时跳过原生对话框（不对渲染层暴露任意路径）。
  ipcMain.handle('file:save', async (event, payload) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    try {
      if (!mainWindow || win !== mainWindow) return { saved: false, error: '无效的保存请求' };
      const data = payload && typeof payload === 'object' ? payload : {};
      const suggestedName = sanitizeFileName(data.suggestedName);
      const filters = sanitizeFilters(data.filters);
      const buffer = toBuffer(data.data);
      const dataDir = backendInfo?.dataDir || app.getPath('userData');
      const exportsDir = path.join(dataDir, 'exports');
      let targetPath = '';
      const testDir = String(process.env.DEEPFIN_SAVE_DIR || '').trim();
      if (testDir) {
        targetPath = path.join(path.resolve(testDir), suggestedName);
      } else {
        const candidates = [];
        for (const key of ['desktop', 'downloads', 'documents']) {
          try { candidates.push(app.getPath(key)); } catch { /* ignore */ }
        }
        const dir = await pickDefaultDir({ candidates, exportsDir });
        const dialogOpts = { title: '保存文件', defaultPath: path.join(dir, suggestedName) };
        if (filters.length) dialogOpts.filters = filters;
        const res = (win && !win.isDestroyed()) ? await dialog.showSaveDialog(win, dialogOpts) : await dialog.showSaveDialog(dialogOpts);
        if (!res || res.canceled || !res.filePath) return { saved: false, canceled: true };
        targetPath = res.filePath;
      }
      const result = await writeExportFile(targetPath, buffer, {
        exportsDir,
        logger: { info: (msg, meta) => logStartup(`[save] ${msg} ${JSON.stringify(meta || {})}`) },
      });
      logStartup(`[save] ${result.fallback ? 'fallback' : 'saved'} bytes=${buffer.length} path=${result.path}${result.fallback ? ` original=${result.originalPath}` : ''}`);
      return result;
    } catch (err) {
      const msg = String(err?.message || '保存文件失败');
      logStartup(`[save] error ${msg}`);
      return { saved: false, error: msg };
    }
  });
  ipcMain.on('theme:changed', (event, payload) => {
    try {
      const pref = payload && ['light', 'dark', 'system'].includes(payload.preference) ? payload.preference : 'system';
      nativeTheme.themeSource = pref;
      if (backendInfo) backendInfo.themePreference = pref;
    } catch { /* ignore */ }
  });

  app.whenReady().then(async () => {
    logStartup('app ready');
    // 权限：剪贴板写入允许（复制例句/令牌），其余一律拒绝
    try {
      const allowed = new Set(['clipboard-sanitized-write']);
      session.defaultSession.setPermissionRequestHandler((_wc, permission, callback) => callback(allowed.has(permission)));
      session.defaultSession.setPermissionCheckHandler((_wc, permission) => allowed.has(permission));
    } catch { /* ignore */ }
    try {
      await startBackend();
      createWindow();
    } catch (err) {
      startupError = String(err?.stack || err?.message || err);
      console.error('[DeepFin desktop] 启动失败：', err);
      logStartup(`STARTUP ERROR: ${startupError}`);
      try { fs.appendFileSync(path.join(app.getPath('userData'), 'desktop-error.log'), `[${new Date().toISOString()}] startup: ${startupError}\n`); } catch { /* ignore */ }
      // 自测/无人值守环境可设 DEEPFIN_NO_ERROR_DIALOG=1 避免原生对话框阻塞进程退出；普通用户仍看到错误提示
      if (process.env.DEEPFIN_NO_ERROR_DIALOG !== '1') {
        try { dialog.showErrorBox('知鱼 DeepFin 启动失败', `无法启动本地服务：\n${String(err?.message || err)}`); } catch { /* ignore */ }
      }
      app.quit();
    }
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0 && backendInfo) createWindow();
  });

  app.on('window-all-closed', () => { app.quit(); });

  // 退出前优雅关闭后端（停止监听、释放端口、刷新任务持久化），再真正退出
  app.on('before-quit', (event) => {
    if (quitting || !backend) return;
    event.preventDefault();
    quitting = true;
    allowClose = true; // 已进入退出流程：放行窗口关闭事件
    clearClosePending();
    const b = backend;
    backend = null;
    Promise.race([Promise.resolve(b.close()).catch(() => {}), new Promise((r) => setTimeout(r, 2500))])
      .finally(() => { app.quit(); });
  });

  // 记录未处理异常（不弹原生对话框打断；写入 userData 日志便于排障）
  process.on('uncaughtException', (err) => {
    try { fs.appendFileSync(path.join(app.getPath('userData'), 'desktop-error.log'), `[${new Date().toISOString()}] ${err?.stack || err}\n`); } catch { /* ignore */ }
  });
  process.on('unhandledRejection', (err) => {
    try { fs.appendFileSync(path.join(app.getPath('userData'), 'desktop-error.log'), `[${new Date().toISOString()}] unhandledRejection: ${err?.stack || err}\n`); } catch { /* ignore */ }
  });
}
