import { AppError, ErrorCodes } from './errors.js';

/**
 * 从文本中截取第一个平衡的 JSON 值（对象或数组），跳过字符串内的括号。
 * @param {string} text
 * @returns {string|null}
 */
export function extractBalancedJson(text) {
  if (typeof text !== 'string') return null;
  const s = text;
  const startObj = s.indexOf('{');
  const startArr = s.indexOf('[');
  let start = -1;
  let open = '';
  let close = '';
  if (startObj === -1 && startArr === -1) return null;
  if (startObj === -1) { start = startArr; open = '['; close = ']'; }
  else if (startArr === -1) { start = startObj; open = '{'; close = '}'; }
  else if (startObj < startArr) { start = startObj; open = '{'; close = '}'; }
  else { start = startArr; open = '['; close = ']'; }

  let depth = 0;
  let inString = false;
  let escape = false;
  for (let i = start; i < s.length; i++) {
    const ch = s[i];
    if (inString) {
      if (escape) escape = false;
      else if (ch === '\\') escape = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') { inString = true; continue; }
    if (ch === open) depth++;
    else if (ch === close) {
      depth--;
      if (depth === 0) return s.slice(start, i + 1);
    }
  }
  return null;
}

/**
 * 容错解析 LLM 返回的 JSON：去掉代码围栏、前后说明文字，再尝试 JSON.parse。
 * @param {string} text
 * @returns {any}
 * @throws {AppError} MODEL_BAD_RESPONSE
 */
export function parseJsonLoose(text) {
  if (typeof text !== 'string' || !text.trim()) {
    throw new AppError(ErrorCodes.MODEL_BAD_RESPONSE, '模型返回为空，无法解析为 JSON', { status: 502 });
  }
  let s = text.replace(/^\uFEFF/, '').trim();
  // 去掉 Markdown 代码围栏
  const fence = /^```(?:json|JSON)?\s*([\s\S]*?)\s*```\s*$/.exec(s);
  if (fence) s = fence[1].trim();
  try {
    return JSON.parse(s);
  } catch { /* 继续尝试提取平衡片段 */ }
  const candidate = extractBalancedJson(s);
  if (candidate) {
    try {
      return JSON.parse(candidate);
    } catch { /* fallthrough */ }
  }
  throw new AppError(ErrorCodes.MODEL_BAD_RESPONSE, '模型返回内容不是合法 JSON', {
    status: 502,
    details: { preview: s.slice(0, 200) },
  });
}

/** 压缩 JSON 字符串用于喂给模型（减少 token）。 */
export function compactJson(value) {
  return JSON.stringify(value);
}
