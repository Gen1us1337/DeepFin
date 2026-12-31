/**
 * S1 文笔硬指标（纯本地、确定性、不调用 AI）。
 * computeStyleMetrics(text) 从纯文本计算「文笔指纹」：句长/段落/对话占比、人称频率、标点密度、
 * 比喻词频、成语/文言词比例、高频意象词、章末钩子粗分类。
 * 结果写入 data/books/<id>/styleMetrics.json（逐章 + 汇总），汇总摘要进入总评提示词与报告「文笔指纹」卡。
 */

export const SIMILE_WORDS = Object.freeze(['仿佛', '宛如', '犹如', '好似', '宛若', '好像', '如同', '似乎', '好比', '恰似', '似的', '像是', '像']);
export const CLASSICAL_WORDS = Object.freeze(['之', '乎', '者也', '矣', '焉', '哉', '吾', '汝', '尔', '莫若', '未尝', '须臾', '顷刻', '岂', '何以', '是以', '然则', '故而', '遂', '乃', '亦', '皆', '此']);
export const IDIOM_WORDS = Object.freeze([
  '一箭双雕', '画蛇添足', '守株待兔', '刻舟求剑', '掩耳盗铃', '亡羊补牢', '塞翁失马', '杯弓蛇影',
  '草木皆兵', '风声鹤唳', '四面楚歌', '破釜沉舟', '卧薪尝胆', '负荆请罪', '完璧归赵', '纸上谈兵',
  '指鹿为马', '一鸣惊人', '一诺千金', '一字千金', '一叶知秋', '一往无前', '一触即发', '一蹴而就',
  '一针见血', '一视同仁', '一帆风顺', '一败涂地', '一贫如洗', '一干二净', '一举两得', '一劳永逸',
  '一脉相承', '一网打尽', '一意孤行', '一塌糊涂', '一清二楚', '一五一十', '一如既往', '一目了然',
  '一丝不苟', '不约而同', '不谋而合', '不寒而栗', '不厌其烦', '不以为然', '不知所措', '不由自主',
  '不言而喻', '不胫而走', '不攻自破', '不遗余力', '不辞而别', '不计其数', '不屈不挠', '不紧不慢',
  '不可思议', '不动声色', '不动如山', '心照不宣', '心有余悸', '心不在焉', '心猿意马', '心领神会',
  '心安理得', '心惊胆战', '心灰意冷', '心花怒放', '心惊肉跳', '心如止水', '心乱如麻', '心血来潮',
  '风平浪静', '风起云涌', '风尘仆仆', '风华正茂', '风驰电掣', '风雨同舟', '风烛残年', '风餐露宿',
  '恍然大悟', '恍如隔世', '若隐若现', '若无其事', '若有所思', '迫在眉睫', '迫不及待', '千钧一发',
  '千军万马', '千变万化', '千辛万苦', '千载难逢', '千头万绪', '千丝万缕', '千疮百孔', '千篇一律',
  '万众瞩目', '万籁俱寂', '万无一失', '万象更新', '瞬息万变', '转瞬即逝', '稍纵即逝', '应接不暇',
  '目不转睛', '目不暇接', '目瞪口呆', '目中无人', '历历在目', '触目惊心', '拭目以待', '叹为观止',
  '安然无恙', '黯然失色', '黯然神伤', '理所当然', '当之无愧', '毫不犹豫', '毫不留情', '了如指掌',
]);
const PRONOUN_SINGLE = ['我', '你', '他', '她', '它'];
const PRONOUN_PLURAL = ['我们', '你们', '他们', '她们', '咱们', '自己'];
const PUNCT_KEYS = { '？': '？', '?': '？', '！': '！', '!': '！', '…': '…', '—': '—', '；': '；', ';': '；' };
const STOP_CHARS = new Set('的了是在和就不人都一也又很到说要去你会着没有看好自己这那他她它们个上下中来里去与及或但而被把让给对向从对于为以之其所而且则如若因所吗呢吧啊呀哦嗯'.split(''));
const STOP_BIGRAMS = new Set(['一个', '没有', '什么', '这个', '那个', '我们', '他们', '她们', '自己', '起来', '出来', '过来', '下来', '上去', '下去', '进去', '回来', '回去', '过来', '这样', '那样', '这里', '那里', '时候', '已经', '还是', '就是', '只是', '可是', '但是', '因为', '所以', '如果', '虽然', '然后', '于是', '接着', '而且', '并且', '或者', '不是', '不会', '不能', '可以', '可能', '应该', '需要', '知道', '觉得', '看到', '看着', '一样', '一起', '一点', '一直', '一定', '似乎', '仿佛', '好像', '宛如', '一般', '声音', '眼睛', '目光', '脸上', '心里']);
const ACTION_RE = /(走|跑|推|拉|握|抓|放|关|开|转身|回头|抬头|低头|站起|坐下|起身|伸手|迈|冲|退|追|扔|递|接|合上|打开|敲|踢|扑|扶|抱|抬|落|停|撞|扯|拽|按住|松开|点|摇头|点头|挥手|站|坐|躺|蹲|翻|捡|拿|提|按|扯|撕|摔|跨|跃)/;
const SENTENCE_SPLIT_RE = /[。！？!?]+|…+/;

function round(n, d = 3) {
  const p = 10 ** d;
  return Math.round((Number(n) || 0) * p) / p;
}
function nonWs(s) { return String(s ?? '').replace(/\s+/g, ''); }
function countOccurrences(text, word) {
  if (!word) return 0;
  let n = 0; let from = 0;
  for (;;) { const i = text.indexOf(word, from); if (i < 0) break; n++; from = i + word.length; }
  return n;
}

function splitSentences(text) {
  return String(text || '').split(SENTENCE_SPLIT_RE).map((s) => s.replace(/[”」』"’'）)】\s]+$/g, '').trim()).filter(Boolean);
}

/** 把段落拆成句子（用于章末钩子分类）。 */
function lastSentence(text) {
  const paras = String(text || '').split(/\n+/).map((p) => p.trim()).filter(Boolean);
  if (paras.length === 0) return '';
  const pieces = splitSentences(paras[paras.length - 1]);
  return pieces.length ? pieces[pieces.length - 1] : paras[paras.length - 1];
}

/** 章末钩子粗分类：疑问 / 感叹 / 省略 / 动作 / 陈述（按原文最后一句的结尾标点/动词判断）。 */
export function classifyHook(text) {
  const paras = String(text ?? '').split(/\n+/).map((p) => p.trim()).filter(Boolean);
  if (paras.length === 0) return { type: 'statement', label: '陈述', text: '' };
  const rawTail = paras[paras.length - 1].replace(/[”」』"’'）)】\s]+$/g, '');
  const last = lastSentence(text) || rawTail;
  const snippet = (last || rawTail).slice(-60);
  if (!rawTail) return { type: 'statement', label: '陈述', text: '' };
  if (/[？?]$/.test(rawTail)) return { type: 'question', label: '疑问', text: snippet };
  if (/[！!]$/.test(rawTail)) return { type: 'exclamation', label: '感叹', text: snippet };
  if (/(…|\.{3,})$/.test(rawTail)) return { type: 'ellipsis', label: '省略', text: snippet };
  if (ACTION_RE.test(rawTail.slice(-24))) return { type: 'action', label: '动作', text: snippet };
  return { type: 'statement', label: '陈述', text: snippet };
}

function median(sorted) {
  const n = sorted.length;
  if (n === 0) return 0;
  return n % 2 === 1 ? sorted[(n - 1) / 2] : (sorted[n / 2 - 1] + sorted[n / 2]) / 2;
}

function topImagery(text, max = 8) {
  const map = new Map();
  let run = '';
  const flush = () => {
    if (run.length >= 2) {
      for (let i = 0; i + 1 < run.length; i++) {
        const w = run.slice(i, i + 2);
        if (STOP_CHARS.has(w[0]) || STOP_CHARS.has(w[1]) || STOP_BIGRAMS.has(w)) continue;
        map.set(w, (map.get(w) || 0) + 1);
      }
    }
    run = '';
  };
  for (const ch of String(text || '')) {
    if (/[\u4e00-\u9fff]/.test(ch)) run += ch; else flush();
  }
  flush();
  return [...map.entries()].filter(([, c]) => c >= 2).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, max).map(([word, count]) => ({ word, count }));
}

/**
 * 计算一段纯文本的文笔硬指标。
 * @param {string} rawText
 * @returns {object} 指标对象（全部为 0~1 比例或计数；确定性，无随机/时间字段）
 */
export function computeStyleMetrics(rawText) {
  const text = String(rawText ?? '');
  const chars = nonWs(text).length;
  const paras = text.split(/\n+/).map((p) => p.trim()).filter(Boolean);
  const sentences = splitSentences(text);
  const lengths = sentences.map((s) => nonWs(s).length).filter((n) => n > 0).sort((a, b) => a - b);
  const n = lengths.length;
  const mean = n ? lengths.reduce((a, b) => a + b, 0) / n : 0;
  const variance = n ? lengths.reduce((a, b) => a + (b - mean) ** 2, 0) / n : 0;
  const short = lengths.filter((x) => x <= 10).length;
  const long = lengths.filter((x) => x >= 30).length;

  // 对话：中文引号 / 书名式引号 / 直角引号 / 英文双引号
  let dialogueChars = 0;
  for (const m of text.matchAll(/“([^”]*)”|「([^」]*)」|『([^』]*)』|"([^"\n]*)"/g)) {
    dialogueChars += nonWs(m[1] ?? m[2] ?? m[3] ?? m[4] ?? '').length;
  }

  const pronounCounts = {};
  for (const p of PRONOUN_SINGLE) pronounCounts[p] = countOccurrences(text, p);
  for (const p of PRONOUN_PLURAL) pronounCounts[p] = countOccurrences(text, p);
  const pronounTotal = Object.values(pronounCounts).reduce((a, b) => a + b, 0);
  const perK = (c) => (chars ? round((c / chars) * 1000, 2) : 0);

  const punctCounts = { '？': 0, '！': 0, '…': 0, '—': 0, '；': 0 };
  for (const ch of text) { const k = PUNCT_KEYS[ch]; if (k) punctCounts[k]++; }
  const punctTotal = Object.values(punctCounts).reduce((a, b) => a + b, 0);
  const punctPerK = {};
  for (const k of Object.keys(punctCounts)) punctPerK[k] = perK(punctCounts[k]);

  let simileCount = 0;
  const simileMap = new Map();
  for (const w of SIMILE_WORDS) {
    const c = countOccurrences(text, w);
    if (c > 0) { simileCount += c; simileMap.set(w, c); }
  }
  // 「像」是其他比喻词的子串：避免重复计数（含「像」的词已被「好像/像是/像」分别计数，这里按总词表独立计数，仅作粗略频次）
  const similes = [...simileMap.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([word, count]) => ({ word, count }));

  let classicalCount = 0;
  for (const w of CLASSICAL_WORDS) classicalCount += countOccurrences(text, w);
  const idiomHits = [];
  let idiomChars = 0;
  for (const w of IDIOM_WORDS) {
    const c = countOccurrences(text, w);
    if (c > 0) { idiomHits.push({ word: w, count: c }); idiomChars += c * 4; }
  }

  return {
    chars,
    sentences: n,
    paragraphs: paras.length,
    dialogueChars,
    dialogueRatio: chars ? round(dialogueChars / chars, 3) : 0,
    sentenceLength: {
      mean: round(mean, 1), median: round(median(lengths), 1), std: round(Math.sqrt(variance), 1),
      shortRatio: n ? round(short / n, 3) : 0, longRatio: n ? round(long / n, 3) : 0,
    },
    paragraphLength: { mean: paras.length ? round(chars / paras.length, 1) : 0 },
    pronouns: { counts: pronounCounts, total: pronounTotal, perK: perK(pronounTotal) },
    punctuation: { counts: punctCounts, perK: punctPerK, total: punctTotal, densityPerK: perK(punctTotal) },
    simile: { count: simileCount, perK: perK(simileCount), top: similes },
    idiom: { count: idiomHits.reduce((a, b) => a + b.count, 0), classicalCount, ratio: chars ? round((idiomChars + classicalCount) / chars, 4) : 0, words: idiomHits.sort((a, b) => b.count - a.count).slice(0, 8) },
    imagery: topImagery(text),
    hook: classifyHook(text),
  };
}

/** 将多份指标（逐章）按字数加权汇总成整书指纹。 */
export function aggregateStyleMetrics(list) {
  const arr = (Array.isArray(list) ? list : []).filter((m) => m && Number(m.chars) > 0);
  if (arr.length === 0) return null;
  const chars = arr.reduce((s, m) => s + (m.chars || 0), 0);
  const wAvg = (pick) => round(arr.reduce((s, m) => s + pick(m) * (m.chars || 0), 0) / chars, 4);
  const dialogueChars = arr.reduce((s, m) => s + (m.dialogueChars || 0), 0);
  const sentences = arr.reduce((s, m) => s + (m.sentences || 0), 0);
  const paragraphs = arr.reduce((s, m) => s + (m.paragraphs || 0), 0);
  const punctCounts = { '？': 0, '！': 0, '…': 0, '—': 0, '；': 0 };
  const pronounCounts = {};
  for (const m of arr) {
    for (const k of Object.keys(punctCounts)) punctCounts[k] += m.punctuation?.counts?.[k] || 0;
    for (const [k, v] of Object.entries(m.pronouns?.counts || {})) pronounCounts[k] = (pronounCounts[k] || 0) + v;
  }
  const perK = (c) => (chars ? round((c / chars) * 1000, 2) : 0);
  const imagery = new Map();
  for (const m of arr) for (const it of m.imagery || []) imagery.set(it.word, (imagery.get(it.word) || 0) + (it.count || 0));
  const hook = [...arr].reverse().find((m) => m.hook?.text)?.hook || { type: 'statement', label: '陈述', text: '' };
  const idiomCount = arr.reduce((s, m) => s + (m.idiom?.count || 0), 0);
  const classicalCount = arr.reduce((s, m) => s + (m.idiom?.classicalCount || 0), 0);
  return {
    chars, sentences, paragraphs, dialogueChars, dialogueRatio: round(dialogueChars / chars, 3),
    sentenceLength: {
      mean: round(wAvg((m) => m.sentenceLength?.mean || 0), 1),
      median: round(wAvg((m) => m.sentenceLength?.median || 0), 1),
      std: round(wAvg((m) => m.sentenceLength?.std || 0), 1),
      shortRatio: wAvg((m) => m.sentenceLength?.shortRatio || 0),
      longRatio: wAvg((m) => m.sentenceLength?.longRatio || 0),
    },
    paragraphLength: { mean: paragraphs ? round(chars / paragraphs, 1) : 0 },
    pronouns: { counts: pronounCounts, total: Object.values(pronounCounts).reduce((a, b) => a + b, 0), perK: perK(Object.values(pronounCounts).reduce((a, b) => a + b, 0)) },
    punctuation: { counts: punctCounts, perK: Object.fromEntries(Object.keys(punctCounts).map((k) => [k, perK(punctCounts[k])])), total: Object.values(punctCounts).reduce((a, b) => a + b, 0), densityPerK: perK(Object.values(punctCounts).reduce((a, b) => a + b, 0)) },
    simile: { count: arr.reduce((s, m) => s + (m.simile?.count || 0), 0), perK: perK(arr.reduce((s, m) => s + (m.simile?.count || 0), 0)), top: [] },
    idiom: { count: idiomCount, classicalCount, ratio: chars ? round((idiomCount * 4 + classicalCount) / chars, 4) : 0, words: [] },
    imagery: [...imagery.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([word, count]) => ({ word, count })),
    hook,
    chapters: arr.length,
  };
}

/** 汇总成一段供总评提示词参考的纯文本摘要（≤约 600 字）。 */
export function styleMetricsDigest(metrics) {
  const m = metrics;
  if (!m) return '';
  const pct = (x) => `${Math.round((Number(x) || 0) * 100)}%`;
  const lines = [
    `【文笔硬指标（本地统计，非模型判断，供参考）】共 ${m.chapters ?? 1} 章 / ${m.chars || 0} 字；`,
    `句长：均值 ${m.sentenceLength?.mean ?? 0} 字、中位 ${m.sentenceLength?.median ?? 0}、标准差 ${m.sentenceLength?.std ?? 0}；短句(≤10字) ${pct(m.sentenceLength?.shortRatio)}、长句(≥30字) ${pct(m.sentenceLength?.longRatio)}；`,
    `对话占比 ${pct(m.dialogueRatio)}；段落均长约 ${m.paragraphLength?.mean ?? 0} 字；比喻词 ${m.simile?.perK ?? 0} 次/千字；成语/文言比例 ${((m.idiom?.ratio || 0) * 100).toFixed(2)}%；`,
    `标点密度 ${m.punctuation?.densityPerK ?? 0} 次/千字（？${m.punctuation?.counts?.['？'] ?? 0}、！${m.punctuation?.counts?.['！'] ?? 0}、…${m.punctuation?.counts?.['…'] ?? 0}、—${m.punctuation?.counts?.['—'] ?? 0}）；`,
    `高频意象：${(m.imagery || []).slice(0, 6).map((i) => i.word).join('、') || '（无明显高频词）'}；章末钩子：${m.hook?.label || '陈述'}。`,
  ];
  return lines.join('');
}
