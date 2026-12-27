import crypto from 'node:crypto';

/**
 * 生成带前缀的短 ID，例如 b_lq3k9x_1a2b3c4d。
 * 时间戳保证趋势可读，随机段避免并发碰撞。
 * @param {string} prefix
 * @param {number} [bytes=4]
 */
export function newId(prefix = '', bytes = 4) {
  const ts = Date.now().toString(36);
  const rand = crypto.randomBytes(bytes).toString('hex');
  return `${prefix}${prefix ? '_' : ''}${ts}_${rand}`;
}

/** 生成 URL 安全的随机 token（十六进制，默认 32 字节 = 64 字符）。 */
export function randomToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString('hex');
}
