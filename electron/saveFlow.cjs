/**
 * 知鱼 DeepFin · 桌面导出保存的纯逻辑（v0.4.2，CommonJS，可在 node:test 直接 require）
 *
 * 职责：文件名/筛选器清洗、导出数据大小与类型校验、默认可写目录真实探针（桌面→下载→文档→应用数据 exports）、
 * 重名自动编号、直接写入与权限失败时自动改存到 <dataDir>/exports。不依赖 electron；fs 可注入便于测试。
 */
'use strict';

const path = require('node:path');
const nodeFs = require('node:fs/promises');

const MAX_EXPORT_BYTES = 200 * 1024 * 1024;
const FALLBACK_CODES = Object.freeze(['EACCES', 'EPERM', 'EROFS', 'EBUSY', 'EISDIR']);
const RESERVED_WIN = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
const MAX_NAME_LEN = 180;

/** 只取 basename（兼容 / 与 \\ 分隔）、去控制/非法字符、去首尾点与空格、限制长度、规避 Windows 保留名。 */
function sanitizeFileName(input, fallback = 'export.bin') {
  let s = String(input ?? '');
  s = s.split(/[\\/]/).pop() || '';
  s = s.replace(/[\u0000-\u001f\u007f<>:"|?*]/g, '_');
  s = s.replace(/\s+/g, ' ').trim();
  s = s.replace(/^[. ]+|[. ]+$/g, '');
  if (!s) return fallback;
  if (s.length > MAX_NAME_LEN) {
    const ext = path.extname(s).slice(0, 16);
    s = s.slice(0, Math.max(1, MAX_NAME_LEN - ext.length)) + ext;
  }
  if (RESERVED_WIN.test(s) || RESERVED_WIN.test(s.split('.')[0])) s = '_' + s;
  return s || fallback;
}

/** 清洗保存对话框的 filters：最多 8 组、名称 ≤60 字、扩展名仅字母数字（1–12 位，去前导点）、每组最多 8 个。 */
function sanitizeFilters(filters) {
  if (!Array.isArray(filters)) return [];
  const out = [];
  for (const f of filters.slice(0, 8)) {
    if (!f || typeof f !== 'object') continue;
    const name = String(f.name || '').trim().slice(0, 60) || '文件';
    const exts = [...new Set((Array.isArray(f.extensions) ? f.extensions : [])
      .map((e) => String(e || '').trim().replace(/^\.+/, '').toLowerCase())
      .filter((e) => /^[a-z0-9]{1,12}$/.test(e)))].slice(0, 8);
    if (!exts.length) continue;
    out.push({ name, extensions: exts });
  }
  return out;
}

/** ArrayBuffer / TypedArray（Node Buffer 也是 Uint8Array）→ Buffer，并做 200MB 上限校验。 */
function toBuffer(data) {
  let buf;
  if (data instanceof ArrayBuffer) buf = Buffer.from(new Uint8Array(data));
  else if (ArrayBuffer.isView(data)) buf = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  else throw new Error('文件内容无效：需要 ArrayBuffer 或 TypedArray');
  if (buf.length > MAX_EXPORT_BYTES) throw new Error('文件太大：桌面保存最多支持 200MB');
  return buf;
}

/** 真实可写探测：在目录里创建并删除临时探针文件（不能只看 access/ACL，Low IL 受 no-write-up 限制）。 */
async function isWritableDir(dir, { fsImpl = nodeFs, probePrefix = '.deepfin-write-test-' } = {}) {
  if (!dir) return false;
  const probe = path.join(dir, `${probePrefix}${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.tmp`);
  try {
    await fsImpl.writeFile(probe, 'ok');
    try { await fsImpl.unlink(probe); } catch { /* ignore */ }
    return true;
  } catch {
    try { await fsImpl.unlink(probe); } catch { /* ignore */ }
    return false;
  }
}

/** 依次探测 candidates（桌面→下载→文档）；都不可写则 mkdir -p exportsDir 并返回它。 */
async function pickDefaultDir({ candidates = [], exportsDir, fsImpl = nodeFs } = {}) {
  for (const dir of candidates) {
    if (dir && await isWritableDir(dir, { fsImpl })) return dir;
  }
  if (!exportsDir) throw new Error('找不到可写目录用于保存文件');
  await fsImpl.mkdir(exportsDir, { recursive: true });
  return exportsDir;
}

/** 目标目录中若已有同名文件，则依次尝试 "<base> (2)<ext>"、"<base> (3)<ext>" … */
async function uniqueFileName(dir, fileName, { fsImpl = nodeFs, maxTries = 9999 } = {}) {
  const safe = sanitizeFileName(fileName);
  const ext = path.extname(safe);
  const base = ext ? safe.slice(0, -ext.length) : safe;
  for (let i = 1; i <= maxTries; i += 1) {
    const name = i === 1 ? safe : `${base} (${i})${ext}`;
    const full = path.join(dir, name);
    let exists = true;
    try { await fsImpl.access(full); } catch (err) { if (err && err.code === 'ENOENT') exists = false; else exists = false; }
    if (!exists) return name;
  }
  return `${base} (${Date.now()})${ext}`;
}

function friendlyWriteError(err) {
  const code = String(err?.code || '');
  if (code === 'ENOSPC') return '磁盘空间不足，无法保存文件';
  if (code === 'EACCES' || code === 'EPERM') return '没有写入权限，无法保存文件';
  if (code === 'ENOENT') return '保存位置不存在或已被移除，无法保存文件';
  if (code === 'EROFS') return '保存位置是只读的，无法保存文件';
  if (code === 'EISDIR') return '目标位置是一个文件夹，无法保存为文件';
  const msg = String(err?.message || '').trim();
  return msg ? `保存文件失败：${msg}` : '保存文件失败';
}

/**
 * 写入导出文件；若目标位置因权限/只读/同名文件夹等原因失败（EACCES/EPERM/EROFS/EBUSY/EISDIR），
 * 自动改存到 exportsDir（重名自动加 (2) 等），返回 { saved:true, path, fallback:true, originalPath }。
 * 其它 IO 错误（磁盘满、路径不存在等）抛出中文错误。
 */
async function writeExportFile(targetPath, buffer, { exportsDir, fsImpl = nodeFs, logger } = {}) {
  try {
    await fsImpl.writeFile(targetPath, buffer);
    return { saved: true, path: targetPath, fallback: false };
  } catch (err) {
    const code = String(err?.code || '');
    if (!FALLBACK_CODES.includes(code) || !exportsDir) throw new Error(friendlyWriteError(err));
    const baseName = path.basename(targetPath) || 'export.bin';
    let fbPath = '';
    try {
      await fsImpl.mkdir(exportsDir, { recursive: true });
      const name = await uniqueFileName(exportsDir, baseName, { fsImpl });
      fbPath = path.join(exportsDir, name);
      await fsImpl.writeFile(fbPath, buffer);
    } catch (err2) {
      throw new Error(friendlyWriteError(err2));
    }
    try { logger?.info?.('导出保存回退到应用数据目录', { originalPath: targetPath, path: fbPath, code }); } catch { /* ignore */ }
    return { saved: true, path: fbPath, fallback: true, originalPath: targetPath };
  }
}

module.exports = {
  MAX_EXPORT_BYTES,
  FALLBACK_CODES,
  sanitizeFileName,
  sanitizeFilters,
  toBuffer,
  isWritableDir,
  pickDefaultDir,
  uniqueFileName,
  friendlyWriteError,
  writeExportFile,
};
