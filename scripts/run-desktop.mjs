#!/usr/bin/env node
/**
 * 开发模式启动 Electron 桌面外壳（npm run desktop 的跨环境包装）：
 * - 读取 electron 包给出的可执行文件路径并启动当前项目根（`electron . <args>`）；
 * - 启动前移除 ELECTRON_RUN_AS_NODE（避免宿主环境把 Electron 退化成普通 Node 进程，导致 main.cjs 里 app 为 undefined）；
 * - 透传额外参数（如 --remote-debugging-port=9222 供自测使用）；退出码与子进程一致。
 */
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
let electronPath;
try { electronPath = require('electron'); } catch { electronPath = null; }
if (!electronPath) {
  console.error('未找到 Electron：请先在项目根运行 npm install（开发依赖已包含 electron）。');
  process.exit(1);
}
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
const child = spawn(electronPath, [ROOT, ...process.argv.slice(2)], { cwd: ROOT, env, stdio: 'inherit' });
child.on('exit', (code, signal) => {
  if (signal) process.kill(process.pid, signal);
  else process.exit(code ?? 0);
});
child.on('error', (err) => { console.error('启动 Electron 失败：', err.message); process.exit(1); });
