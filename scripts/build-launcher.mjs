#!/usr/bin/env node
/**
 * 编译 Windows 启动器 dist/知鱼 DeepFin.exe（不引入任何第三方依赖）：
 *  - 使用系统自带的 .NET Framework 4.x csc.exe 编译 scripts/launcher/DeepFinLauncher.cs；
 *  - 生成的 launcher 与 DeepFin-*-portable.exe 放在同一目录（dist/），双击启动：
 *      现代 Windows（build ≥ 19041）→ 原样启动便携版 exe（Chromium 沙箱保持开启）；
 *      旧内核（如 Windows Server 2019 build 17763）→ 只为子进程关闭 Chromium 沙箱并追加 --no-sandbox，避免窗口进程创建即崩溃。
 *  - 若系统没有 csc.exe 或 dist/ 尚无 portable 包，给出提示并跳过（不使构建失败；现代 Windows 可直接双击 portable exe）。
 * 用法：node scripts/build-launcher.mjs
 */
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const SRC = path.join(ROOT, 'scripts', 'launcher', 'DeepFinLauncher.cs');
const ICON = path.join(ROOT, 'build', 'icon.ico');
const OUT = path.join(DIST, '知鱼 DeepFin.exe');

function findCsc() {
  const roots = [process.env.WINDIR || 'C:\\Windows', 'C:\\Windows'];
  const rels = ['Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe', 'Microsoft.NET\\Framework\\v4.0.30319\\csc.exe'];
  for (const r of roots) for (const rel of rels) {
    const p = path.join(r, rel);
    if (fs.existsSync(p)) return p;
  }
  return null;
}

function main() {
  const csc = findCsc();
  if (!csc) {
    console.warn('[build-launcher] 未找到 .NET Framework csc.exe，跳过启动器编译。现代 Windows 可直接双击 dist/DeepFin-*-portable.exe。');
    return 0;
  }
  fs.mkdirSync(DIST, { recursive: true });
  const args = ['/nologo', '/target:winexe', '/platform:x64', '/optimize+', '/codepage:65001', '/r:System.Windows.Forms.dll'];
  if (fs.existsSync(ICON)) args.push(`/win32icon:${ICON}`);
  args.push(`/out:${OUT}`, SRC);
  const r = spawnSync(csc, args, { encoding: 'utf8' });
  if (r.status !== 0) {
    console.error('[build-launcher] csc 编译失败：', (r.stdout || '') + (r.stderr || ''));
    return 1;
  }
  const size = fs.statSync(OUT).size;
  console.log(`[build-launcher] 已生成 dist/知鱼 DeepFin.exe（${(size / 1024).toFixed(0)} KB）`);
  return 0;
}

process.exit(main());
