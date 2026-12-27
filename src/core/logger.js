/**
 * 轻量结构化日志器。输出到 stderr（不写入用户数据目录）。
 * 提供 secret 脱敏注册表：任何日志文本中出现已注册密钥都会被替换成 ***。
 */
export function createLogger({ level = 'info', name = 'deepfin', stream = process.stderr, secrets = [] } = {}) {
  const levels = { debug: 10, info: 20, warn: 30, error: 40, silent: 100 };
  const threshold = levels[level] ?? levels.info;
  const secretValues = new Set(secrets.filter((s) => typeof s === 'string' && s.length >= 6));

  function redact(input) {
    let text = typeof input === 'string' ? input : JSON.stringify(input);
    if (text == null) return text;
    for (const secret of secretValues) {
      if (secret && text.includes(secret)) text = text.split(secret).join('***');
    }
    return text;
  }

  function write(lvl, message, meta) {
    if ((levels[lvl] ?? 0) < threshold) return;
    let line = `[${new Date().toISOString()}] ${lvl.toUpperCase()} ${name}${message ? ' ' + redact(String(message)) : ''}`;
    if (meta !== undefined) {
      try { line += ' ' + redact(meta); } catch { line += ' [meta unserializable]'; }
    }
    try { stream.write(redact(line) + '\n'); } catch { /* ignore */ }
  }

  const logger = {
    level,
    debug: (m, meta) => write('debug', m, meta),
    info: (m, meta) => write('info', m, meta),
    warn: (m, meta) => write('warn', m, meta),
    error: (m, meta) => write('error', m, meta),
    child(scope) {
      return createLogger({ level, name: `${name}:${scope}`, stream, secrets: [...secretValues] });
    },
    addSecret(value) {
      if (typeof value === 'string' && value.length >= 6) secretValues.add(value);
    },
    redact,
  };
  return logger;
}

/** 把日志中出现的已注册密钥替换为 ***。 */
export function redactSecrets(text, secrets = []) {
  let out = typeof text === 'string' ? text : String(text ?? '');
  for (const secret of secrets) {
    if (typeof secret === 'string' && secret.length >= 6 && out.includes(secret)) {
      out = out.split(secret).join('***');
    }
  }
  return out;
}

/** 对密钥做掩码展示：sk-abcd****wxyz → 只保留首尾少量字符。 */
export function maskSecret(value) {
  if (typeof value !== 'string' || value.length === 0) return '';
  if (value.length <= 8) return '****';
  return `${value.slice(0, 3)}****${value.slice(-4)}`;
}
