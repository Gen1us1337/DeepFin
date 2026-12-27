import { AppError, ErrorCodes } from './errors.js';

/**
 * 解析 multipart/form-data 请求体（仅内存解析，调用方先限制总大小）。
 * @param {Buffer} buffer 完整请求体
 * @param {string} contentType 请求头 Content-Type
 * @returns {{fields: Record<string,string>, files: Array<{field:string, filename:string, contentType:string, data:Buffer}>}}
 */
export function parseMultipart(buffer, contentType) {
  const m = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType || '');
  if (!m) {
    throw new AppError(ErrorCodes.BAD_REQUEST, 'multipart 请求缺少 boundary', { status: 400 });
  }
  const boundary = `--${(m[1] || m[2]).trim()}`;
  const boundaryBuf = Buffer.from(boundary, 'latin1');
  const fields = {};
  const files = [];

  let position = buffer.indexOf(boundaryBuf);
  if (position === -1) {
    throw new AppError(ErrorCodes.BAD_REQUEST, 'multipart 请求体格式错误', { status: 400 });
  }
  while (position !== -1) {
    let start = position + boundaryBuf.length;
    // 结束标记 --boundary--
    if (buffer[start] === 0x2d && buffer[start + 1] === 0x2d) break;
    // 跳过 CRLF（或 LF）
    if (buffer[start] === 0x0d && buffer[start + 1] === 0x0a) start += 2;
    else if (buffer[start] === 0x0a) start += 1;
    const headerEnd = buffer.indexOf('\r\n\r\n', start, 'latin1');
    if (headerEnd === -1) break;
    const headerText = buffer.subarray(start, headerEnd).toString('utf8');
    const bodyStart = headerEnd + 4;
    const nextBoundary = buffer.indexOf(boundaryBuf, bodyStart);
    if (nextBoundary === -1) break;
    let bodyEnd = nextBoundary;
    // 去掉分界符前的 CRLF
    if (buffer[bodyEnd - 2] === 0x0d && buffer[bodyEnd - 1] === 0x0a) bodyEnd -= 2;
    else if (buffer[bodyEnd - 1] === 0x0a) bodyEnd -= 1;
    const data = buffer.subarray(bodyStart, bodyEnd);

    const headers = {};
    for (const line of headerText.split('\r\n')) {
      const idx = line.indexOf(':');
      if (idx > 0) headers[line.slice(0, idx).trim().toLowerCase()] = line.slice(idx + 1).trim();
    }
    const disposition = headers['content-disposition'] || '';
    const nameMatch = /name="([^"]*)"/.exec(disposition);
    const filenameMatch = /filename\*?=(?:UTF-8''|")?([^";]*)"?/i.exec(disposition);
    const fieldName = nameMatch ? nameMatch[1] : '';
    if (filenameMatch || /filename=/.test(disposition)) {
      let filename = filenameMatch ? filenameMatch[1] : '';
      try { filename = decodeURIComponent(filename); } catch { /* 保留原样 */ }
      files.push({
        field: fieldName,
        filename,
        contentType: headers['content-type'] || 'application/octet-stream',
        data: Buffer.from(data),
      });
    } else if (fieldName) {
      fields[fieldName] = data.toString('utf8');
    }
    position = nextBoundary;
  }
  return { fields, files };
}
