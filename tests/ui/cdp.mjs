/**
 * 极简 Chrome DevTools Protocol 驱动（供 tests/ui、Electron 窗口实测脚本使用，零依赖）。
 * 使用全局 fetch + WebSocket（Node ≥22），启动本机 Edge/Chrome（--headless=new）或连接已开启远程调试端口的桌面窗口。
 */
import { spawn } from 'node:child_process';
import fsp from 'node:fs/promises';
import path from 'node:path';
import net from 'node:net';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => { const p = srv.address().port; srv.close(() => resolve(p)); });
  });
}

export async function waitFor(fn, { timeoutMs = 10000, intervalMs = 120, label = 'condition' } = {}) {
  const t0 = Date.now();
  let lastErr = null;
  for (;;) {
    try {
      const v = await fn();
      if (v) return v;
    } catch (err) { lastErr = err; }
    if (Date.now() - t0 > timeoutMs) throw new Error(`等待超时（${label}）${lastErr ? `：${lastErr.message}` : ''}`);
    await sleep(intervalMs);
  }
}

/** 连接一个页面级 CDP WebSocket。 */
export class CdpPage {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
    this.jsErrors = [];
    this.consoleErrors = [];
    this.cspViolations = [];
    this.ws = null;
  }

  async connect() {
    this.ws = new WebSocket(this.wsUrl);
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('CDP WebSocket 连接超时')), 8000);
      this.ws.addEventListener('open', () => { clearTimeout(timer); resolve(); }, { once: true });
      this.ws.addEventListener('error', (e) => { clearTimeout(timer); reject(new Error(`CDP WebSocket 连接失败：${e?.message || 'error'}`)); }, { once: true });
    });
    this.ws.addEventListener('message', (ev) => {
      let msg = null;
      try { msg = JSON.parse(typeof ev.data === 'string' ? ev.data : Buffer.from(ev.data).toString('utf8')); } catch { return; }
      if (msg.id) {
        const p = this.pending.get(msg.id);
        if (!p) return;
        this.pending.delete(msg.id);
        if (msg.error) p.reject(new Error(`${p.method} 失败：${msg.error.message || JSON.stringify(msg.error)}`));
        else p.resolve(msg.result);
        return;
      }
      this._onEvent(msg.method, msg.params || {});
    });
    await Promise.all([
      this.send('Page.enable'), this.send('Runtime.enable'), this.send('Log.enable'), this.send('DOM.enable'),
    ]);
    return this;
  }

  _onEvent(method, params) {
    if (method === 'Runtime.exceptionThrown') {
      const d = params.exceptionDetails || {};
      const desc = d.exception?.description || d.text || '未捕获异常';
      this.jsErrors.push(String(desc).split('\n')[0].slice(0, 300));
    } else if (method === 'Runtime.consoleAPICalled' && params.type === 'error') {
      const text = (params.args || []).map((a) => a.value ?? a.description ?? '').join(' ').slice(0, 300);
      if (text) this.consoleErrors.push(text);
    } else if (method === 'Log.entryAdded') {
      const e = params.entry || {};
      const text = String(e.text || '');
      if (e.source === 'security' || /Content Security Policy|Refused to (load|apply|execute|connect)/i.test(text)) this.cspViolations.push(`${e.source || ''}: ${text.slice(0, 240)}`);
      else if (e.level === 'error' && !/favicon/i.test(text)) this.consoleErrors.push(`${e.source || ''}: ${text.slice(0, 240)}`);
    }
    for (const fn of this.listeners.get(method) || []) { try { fn(params); } catch { /* ignore */ } }
  }

  send(method, params = {}) {
    if (!this.ws || this.ws.readyState !== 1) return Promise.reject(new Error('CDP 未连接'));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, method });
      try { this.ws.send(JSON.stringify({ id, method, params })); } catch (err) { this.pending.delete(id); reject(err); }
    });
  }

  /** 等待某个 CDP 事件。 */
  waitEvent(method, { timeoutMs = 10000, predicate = null } = {}) {
    return new Promise((resolve, reject) => {
      const list = this.listeners.get(method) || [];
      const timer = setTimeout(() => { const i = list.indexOf(handler); if (i >= 0) list.splice(i, 1); reject(new Error(`等待事件 ${method} 超时`)); }, timeoutMs);
      const handler = (params) => { if (predicate && !predicate(params)) return; clearTimeout(timer); const i = list.indexOf(handler); if (i >= 0) list.splice(i, 1); resolve(params); };
      list.push(handler);
      this.listeners.set(method, list);
    });
  }

  async evaluate(expression, { awaitPromise = true } = {}) {
    const res = await this.send('Runtime.evaluate', { expression, awaitPromise, returnByValue: true, userGesture: true });
    if (res.exceptionDetails) {
      const d = res.exceptionDetails;
      throw new Error(`页面脚本异常：${d.exception?.description || d.text || 'unknown'}`.split('\n').slice(0, 3).join(' | '));
    }
    return res.result?.value;
  }

  /** 页面内工具：等待 DOM 条件（由函数字符串执行，自动轮询）。 */
  async waitForExpression(expression, { timeoutMs = 12000, label = expression } = {}) {
    return waitFor(async () => await this.evaluate(`Boolean(${expression})`), { timeoutMs, label });
  }

  async goto(url, { waitUntil = 'load', settleMs = 120 } = {}) {
    await this.send('Page.navigate', { url });
    if (waitUntil === 'load') await this.waitEvent('Page.loadEventFired', { timeoutMs: 15000 }).catch(() => {});
    await sleep(settleMs);
  }

  async reload() {
    await this.send('Page.reload', { ignoreCache: true });
    await this.waitEvent('Page.loadEventFired', { timeoutMs: 15000 }).catch(() => {});
    await sleep(150);
  }

  async setViewport(width = 1440, height = 900) {
    await this.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  }

  async screenshot(filePath) {
    const res = await this.send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: false });
    await fsp.mkdir(path.dirname(filePath), { recursive: true });
    await fsp.writeFile(filePath, Buffer.from(res.data, 'base64'));
    return filePath;
  }

  /** 给 <input type=file> 设置本地文件（CDP DOM.setFileInputFiles）；弹窗异步重绘导致 nodeId 失效时短暂重试。 */
  async setFileInput(selector, files) {
    let lastErr = null;
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        const { root } = await this.send('DOM.getDocument', { depth: 1 });
        const { nodeId } = await this.send('DOM.querySelector', { nodeId: root.nodeId, selector });
        if (!nodeId) throw new Error(`找不到文件输入框：${selector}`);
        await this.send('DOM.setFileInputFiles', { nodeId, files });
        return;
      } catch (err) {
        lastErr = err;
        if (attempt < 3) await new Promise((r) => setTimeout(r, 160));
      }
    }
    throw lastErr;
  }

  close() { try { this.ws?.close(); } catch { /* ignore */ } }
}

/**
 * 启动无头浏览器（本机 Edge/Chrome），返回 { page, process, close }。只访问 127.0.0.1。
 */
export async function launchHeadless({ exePath, width = 1440, height = 900, userDataDir, extraArgs = [] } = {}) {
  const port = await freePort();
  const profileDir = userDataDir || path.join(process.cwd(), 'tests', '.tmp', `cdp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`);
  await fsp.mkdir(profileDir, { recursive: true });
  const args = [
    '--headless=new', '--disable-gpu', '--hide-scrollbars', '--mute-audio',
    `--remote-debugging-port=${port}`, `--user-data-dir=${profileDir}`, `--window-size=${width},${height}`,
    '--force-device-scale-factor=1', '--no-first-run', '--no-default-browser-check', '--disable-extensions',
    '--disable-background-networking', '--disable-component-update', '--disable-sync', '--disable-translate',
    '--disable-features=Translate,msEdgeSidebarV2,msEdgeCopilot,msEdgeFirstRunExperience',
    ...extraArgs, 'about:blank',
  ];
  const child = spawn(exePath, args, { stdio: 'ignore', windowsHide: true });
  let exited = false; child.on('exit', () => { exited = true; });
  const pageTarget = await waitFor(async () => {
    if (exited) throw new Error('浏览器进程提前退出');
    try {
      const res = await fetch(`http://127.0.0.1:${port}/json/list`);
      const list = await res.json();
      return list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl) || null;
    } catch { return null; }
  }, { timeoutMs: 15000, label: '浏览器远程调试端口' });
  const page = await new CdpPage(pageTarget.webSocketDebuggerUrl).connect();
  await page.setViewport(width, height);
  return {
    page, port, process: child, profileDir,
    async close({ removeProfile = true } = {}) {
      page.close();
      try { child.kill(); } catch { /* ignore */ }
      await waitFor(() => exited, { timeoutMs: 4000, label: '浏览器退出' }).catch(() => {});
      if (removeProfile) await fsp.rm(profileDir, { recursive: true, force: true }).catch(() => {});
    },
  };
}

/** 查找本机可用的 Chromium 浏览器（Edge / Chrome）。 */
export async function findBrowserExe() {
  const candidates = [
    process.env.DEEPFIN_BROWSER_EXE,
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  ].filter(Boolean);
  for (const c of candidates) { try { await fsp.access(c); return c; } catch { /* next */ } }
  throw new Error('未找到 Edge/Chrome（可用环境变量 DEEPFIN_BROWSER_EXE 指定）');
}
