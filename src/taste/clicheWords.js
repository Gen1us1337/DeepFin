/**
 * S4：AI 腔 / 套路词检测（纯本地、确定性；不调用任何模型）。
 * - DEFAULT_CLICHE_WORDS：内置常见中文网文 / AI 陈词滥调词表（可在设置里增删改、一键恢复默认）。
 * - scanClicheWords(text, words)：长词优先、非重叠计数，返回命中词 / 次数 / 上下文片段。
 * - clicheConstraintText(hits, words, { max })：为润色/重写/生成提示词拼出「避免使用这些套路词」约束文本。
 * - 仅用于本地提示与展示，不影响正文校验 / 引文校验。
 */

export const DEFAULT_CLICHE_WORDS = Object.freeze([
  '眸色一暗', '眸色渐深', '眸光一沉', '眼中闪过一丝', '眼底闪过', '瞳孔骤缩', '瞳孔微缩',
  '嘴角勾起一抹', '嘴角勾起', '嘴角微微上扬', '嘴角泛起', '薄唇轻启', '薄唇微启', '唇角微勾',
  '骨节分明', '指尖泛白', '指节泛白', '呼吸一滞', '呼吸一窒', '倒吸一口凉气',
  '空气仿佛凝固', '空气瞬间凝固', '空气仿佛安静了', '气氛瞬间凝固', '时间仿佛静止',
  '危险的气息', '危险而迷人', '意味不明', '意味深长地看了', '似笑非笑', '轻笑一声',
  '低笑出声', '声音低沉而磁性', '嗓音低沉', '低沉磁性', '沙哑着嗓子', '一字一顿地',
  '不由自主地', '情不自禁地', '鬼使神差地', '下意识地',
  '微微一愣', '怔了怔', '愣在原地', '心头一颤', '心中一紧', '心猛地一沉', '心跳漏了一拍',
  '心脏骤停', '心跳如雷', '心如鹿撞', '一股暖流', '心里五味杂陈', '说不出的滋味',
  '仿佛整个世界都安静了', '就像是一道闪电', '如同一记重锤', '宛如天神下凡',
  '画面一转', '与此同时', '不知过了多久', '许久之后', '话音刚落',
  '嘴角的弧度', '眼神复杂', '眼神晦暗不明', '目光深邃', '深不见底', '宛如深渊',
  '霸气侧漏', '杀意凛然', '寒意刺骨', '一股无形的压力', '压迫感扑面而来',
  '饶有兴致地', '玩味地', '挑了挑眉', '眉头微皱', '眉头一皱', '眉头紧锁',
  '无奈地叹了口气', '长舒一口气', '深吸一口气', '深吸了一口气',
  '沉声道', '冷声道', '淡淡道',
  '绝美', '倾国倾城', '宛如谪仙', '宛若神祇', '完美无瑕', '洁白如玉', '修长的手指',
  '整个世界仿佛', '这一刻', '那一瞬间', '然而', '不禁',
  // v0.5.0 去 AI 味 P1（笔记 08 §6）：补充高频万能声线 / 心理告知 / 升华预告 / 情态词
  '轻声说', '沉声说', '缓缓道', '轻声', '沉声', '缓缓地',
  '终于明白', '命运的齿轮', '命运的棋局', '才刚刚开始', '心中涌起', '心头一震',
  '他不知道的是', '声音不大', '带着一丝', '却带着', '似乎明白了什么',
  '空气中弥漫着', '仿佛时间停止', '嘴角微扬', '眉梢一挑', '神色复杂', '目光落寞',
]);

/**
 * v0.5.0 去 AI 味 P1（笔记 08 §6）：高频 AI 味「句式/模板」独立列表（只作避免提示，不做正文校验）。
 * 与 DEFAULT_CLICHE_WORDS 分开维护：词表是固定词，句式需要模型按语义避开；用户仍可自定义词表。
 */
export const DEFAULT_CLICHE_PATTERNS = Object.freeze([
  '不是……而是……（对举解释句，直接写 B 或更自然的说法）',
  '……，带着一丝/一抹/几分……（万能状语）',
  '声音不大，却带着…… / 语气毫无波澜',
  '仿佛/犹如/宛若……一般',
  '他/她感到…… / 他/她意识到…… / 他/她知道……（心理告知）',
  '眼中闪过一丝…… / 嘴角勾起一抹…… / 呼吸一滞 / 指节泛白（万能微表情）',
  '心中涌起一股…… / 心头一震',
  '这一刻…… / 终于明白…… / 从这一刻开始',
  '命运的齿轮/棋局…… / 这一切才刚刚开始',
  '他不知道的是…… / 更大的风暴即将来临（章末旁白预告）',
  '空气仿佛凝固 / 时间仿佛静止',
  '连续 3 句以上同构排比 / 有的……有的……有的……',
  '段尾总结、升华或金句（替读者总结意义）',
  '每句对话都配动作或表情；轻声说/沉声说/淡淡道/缓缓道 等万能声线',
]);

/** 规范化词表：去空白、去重、限制条数与长度；非法输入返回内置默认。 */
export function normalizeClicheWords(words) {
  const src = Array.isArray(words) ? words : DEFAULT_CLICHE_WORDS;
  const seen = new Set();
  const out = [];
  for (const raw of src) {
    if (typeof raw !== 'string') continue;
    const w = raw.replace(/\s+/g, ' ').trim();
    if (!w || w.length > 30 || seen.has(w)) continue;
    seen.add(w);
    out.push(w);
    if (out.length >= 300) break;
  }
  return out;
}

function contextAround(text, start, len, { before = 12, after = 16 } = {}) {
  return {
    before: text.slice(Math.max(0, start - before), start),
    text: text.slice(start, start + len),
    after: text.slice(start + len, start + len + after),
  };
}

/**
 * 确定性扫描：长词优先、非重叠计数。
 * @param {string} text 纯文本
 * @param {string[]} [words] 词表（缺省用内置默认）
 * @param {{maxContextsPerWord?: number}} [opts]
 * @returns {{total:number, distinct:number, hits:Array<{word:string,count:number,contexts:Array<{before:string,text:string,after:string}>}>}}
 */
export function scanClicheWords(text, words = DEFAULT_CLICHE_WORDS, { maxContextsPerWord = 3 } = {}) {
  const source = String(text ?? '');
  const list = normalizeClicheWords(words).slice().sort((a, b) => b.length - a.length || a.localeCompare(b));
  if (!source || list.length === 0) return { total: 0, distinct: 0, hits: [] };
  const covered = new Uint8Array(source.length);
  const map = new Map();
  for (const word of list) {
    let from = 0;
    for (;;) {
      const idx = source.indexOf(word, from);
      if (idx < 0) break;
      from = idx + 1;
      let free = true;
      for (let k = idx; k < idx + word.length; k++) if (covered[k]) { free = false; break; }
      if (!free) continue;
      covered.fill(1, idx, idx + word.length);
      let hit = map.get(word);
      if (!hit) { hit = { word, count: 0, contexts: [] }; map.set(word, hit); }
      hit.count++;
      if (hit.contexts.length < maxContextsPerWord) hit.contexts.push(contextAround(source, idx, word.length));
    }
  }
  const hits = [...map.values()].sort((a, b) => b.count - a.count || b.word.length - a.word.length || a.word.localeCompare(b.word));
  const total = hits.reduce((n, h) => n + h.count, 0);
  return { total, distinct: hits.length, hits };
}

/** 本次文本命中的词 + 词表里的常用项（最多 max 个）——作为提示词的「避免使用」约束。 */
export function avoidWordsForText(text, words = DEFAULT_CLICHE_WORDS, { max = 28 } = {}) {
  const list = normalizeClicheWords(words);
  const scan = scanClicheWords(text, list);
  const picked = [];
  const seen = new Set();
  for (const h of scan.hits) { if (!seen.has(h.word)) { seen.add(h.word); picked.push(h.word); } }
  for (const w of list) {
    if (picked.length >= max) break;
    if (!seen.has(w)) { seen.add(w); picked.push(w); }
  }
  return picked.slice(0, max);
}

/**
 * 拼提示词约束文本（仅文本；插入到编辑/生成提示词的 user 消息中）。
 * @returns {string} 空词表返回 ''
 */
export function clicheConstraintText(wordList = [], { patterns = DEFAULT_CLICHE_PATTERNS } = {}) {
  const list = normalizeClicheWords(wordList).slice(0, 40);
  const pats = (Array.isArray(patterns) ? patterns : []).map((p) => String(p || '').trim()).filter(Boolean);
  const lines = [];
  if (list.length) lines.push(`【避免套路词 / AI 腔】不要使用或改写以下表达（避免出现这些词及其明显变体）：${list.join('、')}。用具体的动作、物件与细节替代。`);
  if (pats.length) lines.push(`【避免 AI 味句式（只作提示，不必机械照删；按语境用具体动作/对话/留白替代）】${pats.join('；')}。`);
  return lines.join('\n');
}

/** v0.5.0：提示词用「避免 AI 味句式」文本（由 prompts.js 的 avoidLine 追加）。 */
export function clichePatternText(patterns = DEFAULT_CLICHE_PATTERNS) {
  const pats = (Array.isArray(patterns) ? patterns : []).map((p) => String(p || '').trim()).filter(Boolean);
  return pats.length ? pats.join('；') : '';
}
