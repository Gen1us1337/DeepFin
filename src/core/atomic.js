import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { AppError, ErrorCodes } from './errors.js';

/** 同步确保目录存在。 */
export function ensureDirSync(dir) {
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/**
 * 是否在原子写时调用 fsync（默认开启，保证断电后不易丢数据）。
 * 测试环境（tests/helpers.mjs）会关闭以适配慢磁盘；生产代码不要修改。
 */
let fsyncEnabled = true;
export function setFsyncEnabled(enabled) {
  fsyncEnabled = Boolean(enabled);
}
export function isFsyncEnabled() {
  return fsyncEnabled;
}

/** 异步确保目录存在。 */
export async function ensureDir(dir) {
  await fsp.mkdir(dir, { recursive: true });
  return dir;
}

function tmpNameFor(file) {
  return `${file}.${process.pid}.${Date.now().toString(36)}.${crypto.randomBytes(4).toString('hex')}.tmp`;
}

async function renameWithRetry(from, to) {
  let lastErr;
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      await fsp.rename(from, to);
      return;
    } catch (err) {
      lastErr = err;
      // Windows 上目标文件被短暂占用时 rename 可能失败，退避重试。
      if (!['EPERM', 'EBUSY', 'EACCES'].includes(err.code)) break;
      await new Promise((r) => setTimeout(r, 20 * (attempt + 1)));
    }
  }
  throw lastErr;
}

/**
 * 原子写文件：写入同目录临时文件 → fsync → rename 覆盖。
 * @param {string} file 目标路径
 * @param {string|Buffer} data 内容
 * @param {{encoding?: BufferEncoding}} [opts]
 */
export async function atomicWriteFile(file, data, { encoding = 'utf8' } = {}) {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  const tmp = tmpNameFor(file);
  try {
    const handle = await fsp.open(tmp, 'w');
    try {
      if (Buffer.isBuffer(data)) await handle.writeFile(data);
      else await handle.writeFile(data, { encoding });
      if (fsyncEnabled) await handle.sync();
    } finally {
      await handle.close();
    }
    await renameWithRetry(tmp, file);
  } catch (err) {
    await fsp.rm(tmp, { force: true }).catch(() => {});
    throw err;
  }
}

/** 同步版本（用于启动早期/测试小数据）。 */
export function atomicWriteFileSync(file, data, { encoding = 'utf8' } = {}) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = tmpNameFor(file);
  try {
    const fd = fs.openSync(tmp, 'w');
    try {
      fs.writeFileSync(fd, data, { encoding: Buffer.isBuffer(data) ? undefined : encoding });
      if (fsyncEnabled) fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmp, file);
  } catch (err) {
    try { fs.rmSync(tmp, { force: true }); } catch { /* ignore */ }
    throw err;
  }
}

/**
 * 读取 JSON 文件；文件不存在返回 fallback；内容损坏抛 DATA_CORRUPT。
 */
export async function readJson(file, fallback = null) {
  let text;
  try {
    text = await fsp.readFile(file, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return fallback;
    throw err;
  }
  try {
    return JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch (err) {
    throw new AppError(ErrorCodes.DATA_CORRUPT, `数据文件损坏，无法解析：${path.basename(file)}`, {
      status: 500,
      details: { file: path.basename(file) },
      cause: err,
    });
  }
}

/** 原子写入 JSON（自动缩进 2 空格）。 */
export async function writeJson(file, value, { pretty = true } = {}) {
  await atomicWriteFile(file, JSON.stringify(value, null, pretty ? 2 : 0) + '\n');
}

/** 删除文件或目录（不存在不报错）。 */
export async function removePath(target) {
  await fsp.rm(target, { recursive: true, force: true });
}

/** 判断目录/文件是否存在。 */
export async function exists(target) {
  try {
    await fsp.access(target);
    return true;
  } catch {
    return false;
  }
}
