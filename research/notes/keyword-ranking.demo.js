'use strict';
/*
 * 关键词检索 + 章节相关度排序 —— 参考实现 + 本地自测（Node 标准库，无依赖）
 * 运行：node keyword-ranking.demo.js
 * 只做确定性本地算法，不调用任何 AI / 网络。
 */

// ---------- 1. 归一化：全角→半角、小写（保持 UTF-16 长度不变，命中位置可回映射原文）----------
function toHalfWidth(ch) {
  const code = ch.codePointAt(0);
  if (code === 0x3000) return ' ';               // 全角空格
  if (code >= 0xff01 && code <= 0xff5e) return String.fromCodePoint(code - 0xfee0);
  return ch;
}
function normalize(text) {
  let out = '';
  for (const ch of text) out += toHalfWidth(ch);
  return out.toLowerCase();
}

// ---------- 2. 英文词边界 ----------
const isAsciiAlnum = (c) => c >= '0' && c <= '9' || c >= 'a' && c <= 'z';
function boundaryOkAt(textNorm, i, term) {
  const leftAscii = isAsciiAlnum(term[0]);
  const rightAscii = isAsciiAlnum(term[term.length - 1]);
  const prev = i > 0 ? textNorm[i - 1] : '';
  const next = i + term.length < textNorm.length ? textNorm[i + term.length] : '';
  const okLeft = !leftAscii || !isAsciiAlnum(prev);
  const okRight = !rightAscii || !isAsciiAlnum(next);
  return okLeft && okRight;
}

// ---------- 3. 非重叠命中（重叠不重复计数）----------
function findHits(textNorm, term) {
  const hits = [];
  const L = term.length;
  if (L === 0) return hits;
  let i = 0;
  while (i <= textNorm.length - L) {
    if (textNorm.startsWith(term, i) && boundaryOkAt(textNorm, i, term)) {
      hits.push(i);
      i += L;                 // 非重叠：跳过整个命中
    } else {
      i += 1;
    }
  }
  return hits;
}

// ---------- 4. 覆盖所有 distinct 命中词的最短窗口跨度（proximity）----------
function minSpanCoveringAll(positions, distinctHit) {
  positions.sort((a, b) => a.pos - b.pos);
  const win = new Map();
  let distinctSeen = 0, left = 0, best = Infinity;
  for (let right = 0; right < positions.length; right++) {
    const p = positions[right];
    win.set(p.term, (win.get(p.term) || 0) + 1);
    if (win.get(p.term) === 1) distinctSeen++;
    while (distinctSeen === distinctHit) {
      const span = positions[right].pos - positions[left].pos + positions[right].term.length;
      if (span < best) best = span;
      const lp = positions[left];
      win.set(lp.term, win.get(lp.term) - 1);
      if (win.get(lp.term) === 0) { win.delete(lp.term); distinctSeen--; }
      left++;
    }
  }
  return best;
}

// ---------- 5. 章节片段高亮 ----------
function makeSnippets(origText, hits, opts) {
  const before = (opts && opts.snippetBefore) || 30;
  const after = (opts && opts.snippetAfter) || 30;
  const max = (opts && opts.maxSnippets) || 3;
  const out = [];
  for (const h of hits.slice(0, max)) {
    const start = Math.max(0, h.pos - before);
    const end = Math.min(origText.length, h.pos + h.term.length + after);
    const raw = origText.slice(start, end).replace(/\s+/g, ' ');
    out.push({
      term: h.term,
      start, end,
      text: (start > 0 ? '…' : '') + raw + (end < origText.length ? '…' : ''),
    });
  }
  return out;
}

// ---------- 6. 主函数 ----------
function scoreChapters(chapters, keywords, options) {
  const opts = Object.assign({ k1: 1.2, b: 0.3, alpha: 0.3, beta: 1.0, gamma: 0.25 }, options || {});
  const N = chapters.length;
  if (N === 0) return [];

  const normTexts = chapters.map((c) => normalize(c.text || ''));
  const normTitles = chapters.map((c) => normalize(c.title || ''));
  const lengths = normTexts.map((t) => t.length);
  const avgLen = lengths.reduce((a, b) => a + b, 0) / Math.max(1, N);

  // 关键词去重（同词取最大权重）
  const termMap = new Map();
  for (const k of keywords) {
    const t = normalize(k.term || '');
    if (!t) continue;
    const w = Math.min(5, Math.max(1, k.weight || 1));
    if (!termMap.has(t) || termMap.get(t) < w) termMap.set(t, w);
  }
  const terms = [...termMap.entries()].map(([term, weight]) => ({ term, weight }));

  // 文档频率 df + IDF（Lucene 风格）
  const df = {};
  for (const t of terms) {
    let c = 0;
    for (const nt of normTexts) if (findHits(nt, t.term).length > 0) c++;
    df[t.term] = c;
  }
  const idf = (t) => Math.log(1 + (N - df[t] + 0.5) / (df[t] + 0.5));

  const results = chapters.map((ch, idx) => {
    const nt = normTexts[idx], title = normTitles[idx], len = lengths[idx];
    const hitsByKeyword = {};
    const positions = [];
    let termScore = 0, distinctHit = 0;

    for (const t of terms) {
      const hs = findHits(nt, t.term);
      hitsByKeyword[t.term] = hs.length;
      if (hs.length > 0) distinctHit++;
      const sat = hs.length * (opts.k1 + 1) /
        (hs.length + opts.k1 * (1 - opts.b + opts.b * len / Math.max(1, avgLen)));
      termScore += t.weight * idf(t.term) * sat;
      for (const p of hs) positions.push({ pos: p, term: t.term, weight: t.weight });
    }

    const coverage = terms.length ? distinctHit / terms.length : 0;
    const coverageFactor = 1 + opts.alpha * coverage;

    let titleBonus = 0;
    const titleHits = [];
    for (const t of terms) {
      if (findHits(title, t.term).length > 0) { titleBonus += opts.beta * t.weight * idf(t.term); titleHits.push(t.term); }
    }

    let proxGain = 0;
    if (distinctHit >= 2) {
      const span = minSpanCoveringAll(positions.slice(), distinctHit);
      if (span !== Infinity && span < len) proxGain = 1 - span / len;
    }

    const raw = termScore * coverageFactor + titleBonus + opts.gamma * proxGain;

    return {
      chapterIndex: ch.index ?? idx,
      _idx: idx,
      title: ch.title,
      raw,
      hitTotal: positions.length,
      hitsByKeyword,
      titleHits,
      coverage: Math.round(coverage * 100) / 100,
      densityPerK: len ? Math.round(positions.length * 1000 / len) : 0,
      len,
      positions,
    };
  });

  const rawTop = Math.max(...results.map((r) => r.raw), 1e-9);
  for (const r of results) {
    r.score = r.raw <= 0 ? 0 : Math.round(100 * r.raw / rawTop);
    r.snippets = makeSnippets(chapters[r._idx].text || '', r.positions, opts);
    delete r._idx;
    delete r.positions;
  }
  results.sort((a, b) => b.score - a.score || b.hitTotal - a.hitTotal || a.chapterIndex - b.chapterIndex);
  return results;
}

export { normalize, findHits, scoreChapters };

// ================= 自测 =================
{
  const chapters = [
    { index: 1, title: '第一章 打脸', text: '林晚把信按在胸口。周叙白冷冷地看着她，说：你不配。这是当众的打脸。打脸之后，全场寂静。' },
    { index: 2, title: '第二章 渡口', text: '雨把码头洗成一块暗青色的玉。船笛穿过雾。两人都没有说话，只是把伞往对方那边偏了偏。' },
    { index: 3, title: '第三章 修罗场', text: '沈既白与周叙白同时看向林晚。气氛一时僵住，谁都没想到修罗场会在这时爆发。修罗场，修罗场，一场大戏。' },
    { index: 4, title: '第四章 潮汐', text: '潮水退去，留下半枚船票。林晚捡起它，忽然想起十年前那个雨夜，以及那封没有寄出的信。信很长，写了很久。' },
    { index: 5, title: '第五章 ＡＩ工具', text: '她用 AI 整理线索，却发现 AI 助手给出的结论自相矛盾。这不像机器，倒像一场蓄谋已久的误导。rain 是雨。' },
  ];

  const show = (label, kw, opts) => {
    const r = scoreChapters(chapters, kw, opts);
    console.log('\n=== ' + label + ' ===');
    for (const x of r) {
      const th = x.titleHits && x.titleHits.length ? ` title=[${x.titleHits.join(',')}]` : '';
      console.log(`#${x.chapterIndex} score=${x.score} hit=${x.hitTotal} coverage=${x.coverage} density/K=${x.densityPerK}${th} | ` +
        Object.entries(x.hitsByKeyword).filter(([, v]) => v > 0).map(([t, v]) => `${t}:${v}`).join(' '));
    }
    const top = r[0];
    console.log('snippets:', top.snippets.map((s) => JSON.stringify(s.text)).join(' / '));
  };

  show('单关键词「打脸」', [{ term: '打脸', weight: 1 }]);
  show('单字噪声「的」', [{ term: '的', weight: 1 }]);
  show('多关键词带权「修罗场」(3) +「打脸」(1)', [{ term: '修罗场', weight: 3 }, { term: '打脸', weight: 1 }]);
  show('包含关系「修罗」vs「修罗场」', [{ term: '修罗', weight: 1 }, { term: '修罗场', weight: 1 }]);
  show('英文大小写+边界「ai」', [{ term: 'ai', weight: 1 }]);
  show('全角「ＡＩ」', [{ term: 'ＡＩ', weight: 1 }]);
  show('重叠不重复「修罗场」在连续文本', [{ term: '修罗场', weight: 1 }]);
  show('标题命中「潮汐」', [{ term: '潮汐', weight: 1 }]);
}
