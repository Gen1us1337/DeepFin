#!/usr/bin/env node
/**
 * 生成知鱼 DeepFin 应用图标（无第三方依赖，纯 Node 标准库）：
 *   build/icon.png（256×256）与 build/icon.ico（16/24/32/48/64/128/256 多尺寸 PNG-in-ICO）
 * 图形：青蓝圆角底（#10A7C4）+ 白色小鱼（与 public/favicon.svg、侧栏品牌图标同一意象）。
 * 用法：node scripts/make-icon.mjs   （electron-builder 的 win.icon 指向 build/icon.ico）
 */
import fsp from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.join(ROOT, 'build');
const BG = [16, 167, 196]; // #10A7C4
const FG = [255, 255, 255];

// ---------------- CRC32 / PNG ----------------
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}
function encodePng(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0; // 8-bit RGBA
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, y * stride + stride);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([sig, chunk('IHDR', ihdr), chunk('IDAT', idat), chunk('IEND', Buffer.alloc(0))]);
}

// ---------------- 形状（归一化 0..1，y 向下） ----------------
function insideRoundedRect(x, y, r = 0.225) {
  const dx = Math.max(r - x, 0, x - (1 - r));
  const dy = Math.max(r - y, 0, y - (1 - r));
  return dx * dx + dy * dy <= r * r;
}
function insideEllipse(x, y, cx, cy, rx, ry) {
  const dx = (x - cx) / rx; const dy = (y - cy) / ry;
  return dx * dx + dy * dy <= 1;
}
function insidePolygon(x, y, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i][0], yi = pts[i][1], xj = pts[j][0], yj = pts[j][1];
    const hit = (yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi;
    if (hit) inside = !inside;
  }
  return inside;
}
function sampleColor(x, y) {
  if (!insideRoundedRect(x, y)) return null;
  const inEye = insideEllipse(x, y, 0.318, 0.438, 0.036, 0.036);
  if (inEye) return BG;
  const inBody = insideEllipse(x, y, 0.42, 0.5, 0.285, 0.185);
  const inTail = insidePolygon(x, y, [[0.655, 0.5], [0.905, 0.3], [0.845, 0.5], [0.905, 0.7]]);
  const inFinTop = insidePolygon(x, y, [[0.40, 0.335], [0.50, 0.335], [0.45, 0.245]]);
  if (inBody || inTail || inFinTop) return FG;
  return BG;
}

function renderIcon(size) {
  const SS = 5; // 每像素 5×5 超采样抗锯齿
  const rgba = Buffer.alloc(size * size * 4);
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const x = (px + (sx + 0.5) / SS) / size;
          const y = (py + (sy + 0.5) / SS) / size;
          const c = sampleColor(x, y);
          if (c) { r += c[0]; g += c[1]; b += c[2]; a += 255; }
        }
      }
      const n = SS * SS;
      const i = (py * size + px) * 4;
      const alpha = a / n;
      if (alpha > 0) {
        rgba[i] = Math.round(r / (a / 255));
        rgba[i + 1] = Math.round(g / (a / 255));
        rgba[i + 2] = Math.round(b / (a / 255));
      }
      rgba[i + 3] = Math.round(alpha);
    }
  }
  return rgba;
}

function buildIco(pngList) {
  const count = pngList.length;
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); header.writeUInt16LE(1, 2); header.writeUInt16LE(count, 4);
  const entries = []; let offset = 6 + count * 16;
  for (const { size, png } of pngList) {
    const e = Buffer.alloc(16);
    e[0] = size >= 256 ? 0 : size; e[1] = size >= 256 ? 0 : size; e[2] = 0; e[3] = 0;
    e.writeUInt16LE(1, 4); e.writeUInt16LE(32, 6);
    e.writeUInt32LE(png.length, 8); e.writeUInt32LE(offset, 12);
    entries.push(e); offset += png.length;
  }
  return Buffer.concat([header, ...entries, ...pngList.map((p) => p.png)]);
}

await fsp.mkdir(OUT_DIR, { recursive: true });
const sizes = [16, 24, 32, 48, 64, 128, 256];
const pngList = [];
for (const size of sizes) {
  const png = encodePng(size, size, renderIcon(size));
  pngList.push({ size, png });
  if (size === 256) await fsp.writeFile(path.join(OUT_DIR, 'icon.png'), png);
}
const ico = buildIco(pngList);
await fsp.writeFile(path.join(OUT_DIR, 'icon.ico'), ico);
console.log(`icon written: build/icon.ico (${ico.length} bytes, ${sizes.join('/')}px) · build/icon.png (${pngList.at(-1).png.length} bytes)`);
