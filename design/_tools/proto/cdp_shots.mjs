// 通过 CDP 驱动 CUA 启动的隔离 Edge，截取 8 张 1440×900 页面图并收集 JS 错误。
import fs from 'node:fs';
import path from 'node:path';

const PORT = process.env.CDP_PORT || '50559';
const BASE = 'file:///C:/Users/Administrator/DS%20Bot/DeepFin/design/ui-prototype.html';
const OUT = 'E:/idea project/dsh/DeepFin/design/mockup-shots';
fs.mkdirSync(OUT, { recursive: true });

const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
const page = list.find(t => t.type === 'page');
if (!page) throw new Error('no page target');
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });

let seq = 0;
const pending = new Map();
let errors = [];
ws.onmessage = ev => {
  const msg = JSON.parse(typeof ev.data === 'string' ? ev.data : Buffer.from(ev.data).toString('utf8'));
  if (msg.id && pending.has(msg.id)) {
    const { resolve, reject } = pending.get(msg.id);
    pending.delete(msg.id);
    if (msg.error) reject(new Error(JSON.stringify(msg.error))); else resolve(msg.result);
    return;
  }
  if (msg.method === 'Runtime.exceptionThrown') {
    const d = msg.params.exceptionDetails;
    errors.push('EXCEPTION: ' + (d.exception && d.exception.description ? d.exception.description : d.text) + ' @' + d.url + ':' + d.lineNumber);
  }
  if (msg.method === 'Runtime.consoleAPICalled' && (msg.params.type === 'error' || msg.params.type === 'assert')) {
    errors.push('CONSOLE.' + msg.params.type + ': ' + msg.params.args.map(a => a.value || a.description || '').join(' ').slice(0, 300));
  }
  if (msg.method === 'Log.entryAdded' && msg.params.entry.level === 'error') {
    errors.push('LOG: ' + msg.params.entry.text.slice(0, 300) + ' ' + (msg.params.entry.url || ''));
  }
};
const send = (method, params = {}) => new Promise((resolve, reject) => {
  const id = ++seq;
  pending.set(id, { resolve, reject });
  ws.send(JSON.stringify({ id, method, params }));
});
const sleep = ms => new Promise(r => setTimeout(r, ms));
const ev = async (expr, awaitPromise = false) => {
  const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise });
  if (r.exceptionDetails) throw new Error('eval failed: ' + JSON.stringify(r.exceptionDetails).slice(0, 400));
  return r.result.value;
};

await send('Page.enable');
await send('Runtime.enable');
await send('Log.enable');
await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
await send('Emulation.setVisibleSize', { width: 1440, height: 900 }).catch(() => {});

const shots = [
  ['light-library', 'light', '/library'],
  ['dark-library', 'dark', '/library'],
  ['light-report', 'light', '/book/1'],
  ['dark-report', 'dark', '/book/1'],
  ['light-desk', 'light', '/work/1'],
  ['dark-desk', 'dark', '/work/1'],
  ['light-settings', 'light', '/settings'],
  ['dark-settings', 'dark', '/settings']
];

for (const [name, theme, hash] of shots) {
  errors = [];
  await send('Page.navigate', { url: `${BASE}?theme=${theme}#${hash}` });
  await sleep(1800);
  const info = await ev(`JSON.stringify({ title: document.title, theme: document.documentElement.dataset.theme, hash: location.hash, win: [innerWidth, innerHeight], bodyW: document.body.scrollWidth, bodyH: document.body.scrollHeight, mainScrollH: (document.getElementById('main')||{}).scrollHeight, mainClientH: (document.getElementById('main')||{}).clientHeight, view: (document.getElementById('view').firstElementChild||{}).className || '', overflowX: document.documentElement.scrollWidth > innerWidth })`);
  const shot = await send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: false });
  fs.writeFileSync(path.join(OUT, name + '.png'), Buffer.from(shot.data, 'base64'));
  console.log(name, '|', info, '| errors:', errors.length ? errors.join(' || ') : 'none');
}

// 额外：窄屏 1100×800 的创作台与设置，检查响应式不崩
for (const [name, theme, hash] of [['narrow-1100-desk', 'light', '/work/1'], ['narrow-1100-settings', 'dark', '/settings']]) {
  await send('Emulation.setDeviceMetricsOverride', { width: 1100, height: 800, deviceScaleFactor: 1, mobile: false });
  errors = [];
  await send('Page.navigate', { url: `${BASE}?theme=${theme}#${hash}` });
  await sleep(1600);
  const info = await ev(`JSON.stringify({ win: [innerWidth, innerHeight], bodyW: document.body.scrollWidth, overflowX: document.documentElement.scrollWidth > innerWidth })`);
  const shot = await send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: false });
  fs.writeFileSync(path.join(OUT, name + '.png'), Buffer.from(shot.data, 'base64'));
  console.log(name, '|', info, '| errors:', errors.length ? errors.join(' || ') : 'none');
}
ws.close();
console.log('done');
