/**
 * TXT 编码检测与解码（纯标准库 TextDecoder）。
 * 支持：UTF-8（BOM/无 BOM）、UTF-16LE/BE（BOM 及无 BOM 零字节启发式）、GB18030/GBK、Big5，最后回退 latin1。
 */

/** 统一换行并移除 BOM 字符。 */
export function normalizeText(text) {
  return String(text)
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .replace(/\u0000/g, '');
}

function tryDecode(buffer, encoding) {
  try {
    const decoder = new TextDecoder(encoding, { fatal: true });
    return decoder.decode(buffer);
  } catch {
    return null;
  }
}

/** 无 BOM 时的 UTF-16 启发式：统计奇偶位置零字节比例。 */
function guessUtf16(buffer) {
  const sample = buffer.subarray(0, Math.min(buffer.length, 8192));
  if (sample.length < 4) return null;
  let evenZero = 0;
  let oddZero = 0;
  let evenTotal = 0;
  let oddTotal = 0;
  for (let i = 0; i < sample.length; i++) {
    if (i % 2 === 0) { evenTotal++; if (sample[i] === 0) evenZero++; }
    else { oddTotal++; if (sample[i] === 0) oddZero++; }
  }
  const totalZeroRatio = (evenZero + oddZero) / sample.length;
  if (totalZeroRatio < 0.1) return null;
  const oddRatio = oddZero / oddTotal;
  const evenRatio = evenZero / evenTotal;
  if (oddRatio > 0.3 && evenRatio < 0.05) return 'utf-16le';
  if (evenRatio > 0.3 && oddRatio < 0.05) return 'utf-16be';
  return null;
}

/**
 * 检测编码并解码为统一换行的字符串。
 * @param {Buffer} input
 * @returns {{text: string, encoding: string, confidence: 'bom'|'strict'|'fallback'}}
 */
export function decodeTextBuffer(input) {
  const buffer = Buffer.isBuffer(input) ? input : Buffer.from(input);
  if (buffer.length === 0) return { text: '', encoding: 'utf-8', confidence: 'bom' };

  // 1) BOM
  if (buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf) {
    return { text: normalizeText(new TextDecoder('utf-8').decode(buffer.subarray(3))), encoding: 'utf-8', confidence: 'bom' };
  }
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) {
    return { text: normalizeText(new TextDecoder('utf-16le').decode(buffer.subarray(2))), encoding: 'utf-16le', confidence: 'bom' };
  }
  if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) {
    return { text: normalizeText(new TextDecoder('utf-16be').decode(buffer.subarray(2))), encoding: 'utf-16be', confidence: 'bom' };
  }

  // 2) 无 BOM 的 UTF-16 零字节启发式
  const utf16 = guessUtf16(buffer);
  if (utf16) {
    const decoded = tryDecode(buffer, utf16);
    if (decoded !== null) return { text: normalizeText(decoded), encoding: utf16, confidence: 'strict' };
  }

  // 3) UTF-8 严格解码
  const utf8 = tryDecode(buffer, 'utf-8');
  if (utf8 !== null) return { text: normalizeText(utf8), encoding: 'utf-8', confidence: 'strict' };

  // 4) 中文传统编码
  for (const enc of ['gb18030', 'gbk', 'big5']) {
    const decoded = tryDecode(buffer, enc);
    if (decoded !== null) return { text: normalizeText(decoded), encoding: enc, confidence: 'strict' };
  }

  // 5) 兜底：UTF-16LE 宽松 / latin1（不抛错）
  const lenientUtf16 = tryDecode(buffer, 'utf-16le');
  if (lenientUtf16 !== null && lenientUtf16.replace(/\uFFFD/g, '').length > 0) {
    return { text: normalizeText(lenientUtf16), encoding: 'utf-16le', confidence: 'fallback' };
  }
  return { text: normalizeText(buffer.toString('latin1')), encoding: 'latin1', confidence: 'fallback' };
}
