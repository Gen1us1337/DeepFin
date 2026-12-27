import zlib from 'node:zlib';

/**
 * 极简 ZIP 读写（纯标准库）。
 * 读：仅支持 stored(0) / deflate(8)，不支持加密与 ZIP64；带条目数/单条大小/总大小上限防 Zip 炸弹。
 * 写：仅 stored(0)（用于测试夹具与示例市场包生成），带 UTF-8 文件名标记。
 */

export class ZipError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'ZipError';
    this.code = code;
  }
}

const EOCD_SIG = 0x06054b50;
const CD_SIG = 0x02014b50;
const LFH_SIG = 0x04034b50;

function findEocd(buf) {
  const min = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= min; i--) {
    if (buf.readUInt32LE(i) === EOCD_SIG) {
      const commentLen = buf.readUInt16LE(i + 20);
      if (i + 22 + commentLen === buf.length) return i;
    }
  }
  return -1;
}

function decodeName(bytes, utf8Flag) {
  if (utf8Flag) return bytes.toString('utf8');
  const utf8 = bytes.toString('utf8');
  if (!utf8.includes('\uFFFD')) return utf8;
  return bytes.toString('latin1');
}

/**
 * 读取 ZIP 中的所有条目（解压后的数据放在 data 中）。
 * @param {Buffer} input
 * @param {{maxEntries?: number, maxEntrySize?: number, maxTotalSize?: number}} [opts]
 * @returns {Array<{name:string, isDirectory:boolean, size:number, compressedSize:number, method:number, data:Buffer}>}
 */
export function readZipEntries(input, { maxEntries = 2000, maxEntrySize = 64 * 1024 * 1024, maxTotalSize = 256 * 1024 * 1024 } = {}) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input);
  if (buf.length < 22) throw new ZipError('ZIP_INVALID', '不是有效的 ZIP 文件（过小）');
  const eocd = findEocd(buf);
  if (eocd < 0) throw new ZipError('ZIP_INVALID', '找不到 ZIP 结束记录');
  const totalEntries = buf.readUInt16LE(eocd + 10);
  const cdSize = buf.readUInt32LE(eocd + 12);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  if (totalEntries === 0xffff || cdOffset === 0xffffffff || cdSize === 0xffffffff) {
    throw new ZipError('ZIP_UNSUPPORTED', '暂不支持 ZIP64 格式');
  }
  if (totalEntries > maxEntries) throw new ZipError('ZIP_LIMIT', `ZIP 条目数超过上限（${maxEntries}）`);
  if (cdOffset + cdSize > buf.length) throw new ZipError('ZIP_INVALID', 'ZIP 中央目录越界');

  const entries = [];
  let pos = cdOffset;
  let totalUncompressed = 0;
  for (let n = 0; n < totalEntries; n++) {
    if (pos + 46 > buf.length || buf.readUInt32LE(pos) !== CD_SIG) {
      throw new ZipError('ZIP_INVALID', 'ZIP 中央目录条目损坏');
    }
    const flags = buf.readUInt16LE(pos + 8);
    const method = buf.readUInt16LE(pos + 10);
    const compressedSize = buf.readUInt32LE(pos + 20);
    const uncompressedSize = buf.readUInt32LE(pos + 24);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const localOffset = buf.readUInt32LE(pos + 42);
    if (pos + 46 + nameLen + extraLen + commentLen > buf.length) throw new ZipError('ZIP_INVALID', 'ZIP 中央目录条目越界');
    const name = decodeName(buf.subarray(pos + 46, pos + 46 + nameLen), (flags & 0x0800) !== 0);
    pos += 46 + nameLen + extraLen + commentLen;

    if (flags & 0x0001) throw new ZipError('ZIP_UNSUPPORTED', `不支持加密 ZIP 条目：${name}`);
    if (compressedSize === 0xffffffff || uncompressedSize === 0xffffffff || localOffset === 0xffffffff) {
      throw new ZipError('ZIP_UNSUPPORTED', '暂不支持 ZIP64 条目');
    }
    if (uncompressedSize > maxEntrySize) throw new ZipError('ZIP_LIMIT', `ZIP 条目过大：${name}`);
    totalUncompressed += uncompressedSize;
    if (totalUncompressed > maxTotalSize) throw new ZipError('ZIP_LIMIT', 'ZIP 解压总大小超过上限');

    if (localOffset + 30 > buf.length || buf.readUInt32LE(localOffset) !== LFH_SIG) {
      throw new ZipError('ZIP_INVALID', `ZIP 本地文件头损坏：${name}`);
    }
    const localNameLen = buf.readUInt16LE(localOffset + 26);
    const localExtraLen = buf.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > buf.length) throw new ZipError('ZIP_INVALID', `ZIP 条目数据越界：${name}`);
    const raw = buf.subarray(dataStart, dataEnd);

    let data;
    if (method === 0) {
      data = Buffer.from(raw);
    } else if (method === 8) {
      try {
        data = zlib.inflateRawSync(raw, { maxOutputLength: maxEntrySize });
      } catch (err) {
        throw new ZipError('ZIP_INVALID', `ZIP 条目解压失败：${name}（${err.message}）`);
      }
    } else {
      throw new ZipError('ZIP_UNSUPPORTED', `不支持的 ZIP 压缩方式 ${method}：${name}`);
    }
    if (data.length > maxEntrySize) throw new ZipError('ZIP_LIMIT', `ZIP 条目过大：${name}`);
    entries.push({ name, isDirectory: name.endsWith('/'), size: data.length, compressedSize, method, data });
  }
  return entries;
}

// ---------- 写 ZIP（stored） ----------

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[i] = c >>> 0;
  }
  return table;
})();

export function crc32(buffer) {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i++) crc = CRC_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function dosDateTime(date = new Date()) {
  const time = ((date.getHours() & 0x1f) << 11) | ((date.getMinutes() & 0x3f) << 5) | ((date.getSeconds() >> 1) & 0x1f);
  const day = (((date.getFullYear() - 1980) & 0x7f) << 9) | (((date.getMonth() + 1) & 0x0f) << 5) | (date.getDate() & 0x1f);
  return { time, day };
}

/**
 * 生成一个 stored 方式的最小 ZIP 文件。
 * @param {Array<{name:string, data:Buffer|string}>} files
 * @returns {Buffer}
 */
export function createZip(files) {
  const { time, day } = dosDateTime();
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const file of files) {
    const nameBuf = Buffer.from(file.name, 'utf8');
    const data = Buffer.isBuffer(file.data) ? file.data : Buffer.from(String(file.data), 'utf8');
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(LFH_SIG, 0);
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0x0800, 6); // UTF-8 flag
    local.writeUInt16LE(0, 8); // method stored
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(day, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, nameBuf, data);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(CD_SIG, 0);
    central.writeUInt16LE(20, 4); // version made by
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(time, 12);
    central.writeUInt16LE(day, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBuf);

    offset += 30 + nameBuf.length + data.length;
  }
  const centralBuf = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(EOCD_SIG, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat([...locals, centralBuf, eocd]);
}
