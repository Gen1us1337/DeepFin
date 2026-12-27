import fs from 'node:fs';

/**
 * 解析 .env 文本（KEY=VALUE，支持 export 前缀、单/双引号、# 注释、行尾 \r）。
 * @param {string} text
 * @returns {Record<string,string>}
 */
export function parseEnvText(text) {
  const out = {};
  for (const rawLine of String(text).split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!m) continue;
    let value = m[2].trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    } else {
      // 去除未加引号时的行尾注释（前面需有空白）
      const idx = value.search(/\s+#/);
      if (idx >= 0) value = value.slice(0, idx).trim();
    }
    out[m[1]] = value.replace(/\\n/g, '\n');
  }
  return out;
}

/**
 * 读取 .env.local 并写入目标 env 对象（默认 process.env）。
 * 默认不覆盖已存在的环境变量（与 dotenv 行为一致）。
 * @param {string} file
 * @param {{target?: Record<string,string|undefined>, override?: boolean}} [opts]
 * @returns {Record<string,string>} 文件里解析出的键值
 */
export function loadEnvFile(file, { target = process.env, override = false } = {}) {
  let text = '';
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') return {};
    throw err;
  }
  const parsed = parseEnvText(text);
  for (const [key, value] of Object.entries(parsed)) {
    if (override || target[key] === undefined || target[key] === '') target[key] = value;
  }
  return parsed;
}

/** 安全读取整数环境变量。 */
export function envInt(env, key, fallback) {
  const n = Number(env?.[key]);
  return Number.isInteger(n) && n > 0 ? n : fallback;
}
