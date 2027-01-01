import { AppError, ErrorCodes } from '../core/errors.js';

/**
 * 创作引擎的输入/输出清洗：04 大纲、06 自检、07 人物图鉴、故事圣经增量、章节正文规范化。
 * 与里程碑 1 的 validate.js 一样：不信任模型字段名/结构，统一清洗、截断、补默认值；
 * 致命结构缺失（非对象、无章节、无 issues 数组等）抛 MODEL_BAD_RESPONSE，由调用方决定重试/失败。
 */

export function toText(value, max = 500) {
  if (typeof value !== 'string') return '';
  const s = value.replace(/\s+/g, ' ').trim();
  return s.length > max ? s.slice(0, max) : s;
}

export function toMultilineText(value, max = 4000) {
  if (typeof value !== 'string') return '';
  const s = value.replace(/\r\n?/g, '\n').replace(/[ \t]+$/gm, '').trim();
  return s.length > max ? s.slice(0, max) : s;
}

export function toStrArray(value, { maxItems = 10, maxLen = 120 } = {}) {
  const list = Array.isArray(value) ? value : (typeof value === 'string' && value.trim() ? [value] : []);
  const out = [];
  for (const item of list) {
    const s = toText(item, maxLen);
    if (s && !out.includes(s)) out.push(s);
    if (out.length >= maxItems) break;
  }
  return out;
}

export function stripWhitespace(text) {
  return String(text ?? '').replace(/\s+/g, '');
}

/** 正文/字数统计：去除空白后的字符数（中文“字数”口径）。 */
export function countWords(text) {
  return stripWhitespace(text).length || 0;
}

/** 去掉模型可能加上的章名前缀（「第 3 章 标题」「Chapter 3: 标题」等），保留纯章名。 */
export function stripChapterPrefix(title) {
  let s = toText(title, 160);
  const patterns = [
    /^第\s*[0-9０-９零〇一二三四五六七八九十百千万两]+\s*[章回节]\s*[：:、.．·\-—]?\s*/,
    /^(?:Chapter|CHAPTER)\s*(?:\d+|[ivxlcdm]+)\s*[：:、.．·\-—]?\s*/,
  ];
  for (const re of patterns) s = s.replace(re, '');
  return s.trim();
}

/**
 * 规范化 LLM 生成的章节正文：
 *  - 去 Markdown 代码围栏；去首尾空行与分隔线；
 *  - 去掉开头的章节标题行（`# ...` 标题；或「第 N 章 …」独立标题行）；
 *  - 去掉末尾的「（本章完）」「——本章完——」等收尾说明。
 * 注意：只处理首行/末行，不动正文句子。
 */
export function normalizeChapterContent(text, { title = '' } = {}) {
  if (typeof text !== 'string') return '';
  let s = text.replace(/\r\n?/g, '\n').trim();
  // 去掉整体代码围栏
  const fence = /^```(?:\w+)?\s*\n([\s\S]*?)\n```\s*$/.exec(s);
  if (fence) s = fence[1].trim();
  let lines = s.split('\n');
  // 去掉开头空行/分隔线
  while (lines.length && (!lines[0].trim() || /^(-{3,}|\*{3,}|_{3,})$/.test(lines[0].trim()))) lines.shift();
  // 去掉首行标题
  if (lines.length) {
    const first = lines[0].trim();
    const isMdHeading = /^#{1,4}\s+\S/.test(first) && first.length <= 80;
    const isChapterHeading = /^第\s*[0-9０-９零〇一二三四五六七八九十百千万两]+\s*[章回节](?:\s+[^\n。！？]{0,40})?$/.test(first) && first.length <= 60;
    const isChapterHeadingEn = /^Chapter\s+(?:\d+|[ivxlcdm]+)(?:[:\s].{0,40})?$/i.test(first) && first.length <= 60;
    const matchesTitle = title && stripChapterPrefix(first) === stripChapterPrefix(title) && first.length <= 80;
    if (isMdHeading || isChapterHeading || isChapterHeadingEn || matchesTitle) lines.shift();
  }
  // 去掉结尾收尾说明与分隔线
  while (lines.length) {
    const last = lines[lines.length - 1].trim();
    if (!last || /^(-{3,}|\*{3,}|_{3,})$/.test(last) || /^[（(【\[]?\s*本章完\s*[)）】\]]?$/.test(last) || /^[—\-]+\s*本章完\s*[—\-]+$/.test(last) || /^（?未完待续）?$/.test(last)) {
      lines.pop();
      continue;
    }
    break;
  }
  // 去掉开头空行
  while (lines.length && !lines[0].trim()) lines.shift();
  return lines.join('\n').trim();
}

function isObj(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function badResponse(message, details) {
  return new AppError(ErrorCodes.MODEL_BAD_RESPONSE, message, { status: 502, details });
}

function normalizeRole(role) {
  const r = toText(role, 20);
  if (/主角|男主|女主/.test(r)) return '主角';
  if (/对手|反派|敌人/.test(r)) return '对手';
  if (/配角|伙伴|盟友/.test(r)) return '核心配角';
  return r || '核心配角';
}

/**
 * 清洗 04 输出。
 * @param {any} raw
 * @param {{chapterLength?: number}} [opts]
 * @returns {{outline: object, warnings: string[]}}
 */
export function sanitizeOutline(raw, { chapterLength = 2500, maxVolumes = Infinity, maxChapters = Infinity } = {}) {
  if (!isObj(raw)) throw badResponse('04 大纲结果不是 JSON 对象');
  const warnings = [];
  const coreRaw = isObj(raw.story_core) ? raw.story_core : (isObj(raw.storyCore) ? raw.storyCore : {});
  const storyCore = {
    logline: toText(coreRaw.logline ?? coreRaw.core, 300),
    theme: toText(coreRaw.theme, 300),
    hook: toText(coreRaw.hook, 300),
  };
  if (!storyCore.logline) storyCore.logline = storyCore.hook || '一个尚未命名核心的故事';
  const plotRaw = isObj(raw.main_plot) ? raw.main_plot : (isObj(raw.mainPlot) ? raw.mainPlot : {});
  const mainPlot = {
    inciting: toText(plotRaw.inciting, 500),
    turn1: toText(plotRaw.turn1 ?? plotRaw.turn_1, 500),
    midpoint: toText(plotRaw.midpoint, 500),
    turn2: toText(plotRaw.turn2 ?? plotRaw.turn_2, 500),
    climax: toText(plotRaw.climax, 500),
    ending: toText(plotRaw.ending, 500),
  };

  const chars = [];
  const seenNames = new Set();
  for (const c of Array.isArray(raw.characters) ? raw.characters : []) {
    if (!isObj(c)) continue;
    const name = toText(c.name, 40);
    if (!name || seenNames.has(name)) continue;
    seenNames.add(name);
    chars.push({
      name,
      role: normalizeRole(c.role),
      identity: toText(c.identity, 120),
      appearance: toStrArray(c.appearance, { maxItems: 5, maxLen: 80 }),
      traits: toStrArray(c.traits, { maxItems: 6, maxLen: 30 }),
      motivation: toText(c.motivation, 200),
      flaw: toText(c.flaw, 200),
      speechTics: toText(c.speech_tics ?? c.speechTics, 160),
      // v0.5.0 去 AI 味 P1：人物口吻示范（最多 3 句，每句 ≤120 字）与禁用腔调（≤120 字），旧数据缺省为空
      speechExamples: toStrArray(c.speech_examples ?? c.speechExamples, { maxItems: 3, maxLen: 120 }),
      speechAvoid: toText(c.speech_avoid ?? c.speechAvoid, 120),
      arc: toText(c.arc, 260),
      isOriginal: c.is_original !== false && c.isOriginal !== false,
    });
    if (chars.length >= 20) break;
  }
  if (chars.length === 0) {
    warnings.push('04 结果没有有效人物卡，已保留空人物列表');
  }

  const wRaw = isObj(raw.world) ? raw.world : {};
  const world = {
    era: toText(wRaw.era, 160),
    rules: toStrArray(wRaw.rules, { maxItems: 8, maxLen: 200 }),
    powerSystem: toText(wRaw.power_system ?? wRaw.powerSystem, 300),
    locations: toStrArray(wRaw.locations, { maxItems: 10, maxLen: 60 }),
    taboos: toStrArray(wRaw.taboos, { maxItems: 8, maxLen: 120 }),
  };

  const foreshadowing = [];
  for (const f of Array.isArray(raw.foreshadowing) ? raw.foreshadowing : []) {
    if (!isObj(f)) continue;
    const content = toText(f.content, 240);
    if (!content) continue;
    const fmt = (v) => {
      if (typeof v === 'number' && Number.isFinite(v) && v > 0) return `第 ${Math.round(v)} 章`;
      return toText(v, 30);
    };
    foreshadowing.push({ content, setup: fmt(f.setup ?? f.setupChapter), reveal: fmt(f.reveal ?? f.revealChapter), status: 'planned' });
    if (foreshadowing.length >= 20) break;
  }
  if (foreshadowing.length < 3) warnings.push(`04 结果只有 ${foreshadowing.length} 条伏笔（建议至少 3 条）`);

  const volumes = [];
  let total = 0;
  const rawVolumes = Array.isArray(raw.outline) ? raw.outline : (Array.isArray(raw.volumes) ? raw.volumes : []);
  // v0.4.2：不再写死 20 卷 / 100 章截断；由调用方按计划章数传入上限（默认 Infinity）
  for (let vi = 0; vi < rawVolumes.length && volumes.length < maxVolumes; vi++) {
    const v = rawVolumes[vi];
    if (!isObj(v)) continue;
    const title = toText(v.volume ?? v.title, 80) || `第 ${vi + 1} 卷`;
    const chs = [];
    for (const c of Array.isArray(v.chapters) ? v.chapters : []) {
      if (!isObj(c)) continue;
      if (total >= maxChapters) break;
      const rawTitle = toText(c.title ?? c.name, 100);
      const chTitle = stripChapterPrefix(rawTitle) || `未命名章节`;
      chs.push({
        title: chTitle,
        goal: toText(c.goal, 300),
        keyEvent: toText(c.key_event ?? c.keyEvent, 400),
        endHook: toText(c.end_hook ?? c.endHook, 300),
        targetWords: chapterLength,
      });
      total++;
    }
    if (chs.length > 0) volumes.push({ title, chapters: chs });
  }
  if (total === 0) throw badResponse('04 结果缺少可用的分章大纲（outline 为空）');
  return {
    outline: { storyCore, mainPlot, characters: chars, world, foreshadowing, volumes, chapterCount: total },
    warnings,
  };
}

// ---------------------------------------------------------------------------
// 06 一致性自检
// ---------------------------------------------------------------------------

export const CONSISTENCY_TYPES = Object.freeze({
  A: '设定一致性', B: '时间线一致性', C: '情节逻辑', D: '伏笔', E: '风格质量', F: '大纲吻合',
});
const SEVERITIES = ['阻断', '需改', '建议'];

/**
 * 清洗 06 自检结果。issues 的 type 为 A~F，typeLabel 为中文类别；
 * ok = 没有「阻断」或「需改」级别的问题（仅建议视为通过）。
 */
export function sanitizeConsistency(raw, { chapterText = '' } = {}) {
  if (!isObj(raw)) throw badResponse('06 自检结果不是 JSON 对象');
  // 容忍模型在「无问题」时省略 issues、只给 summary（真实接口常见）；其余缺 issues 仍视为坏响应
  if (!Array.isArray(raw.issues)) {
    if (typeof raw.summary === 'string' && Object.keys(raw).every((k) => k === 'summary' || k === 'ok')) {
      raw = { ...raw, issues: [] };
    } else {
      throw badResponse('06 自检结果缺少 issues 数组');
    }
  }
  const corpus = stripWhitespace(chapterText);
  const issues = [];
  for (const it of raw.issues) {
    if (!isObj(it)) continue;
    const type = CONSISTENCY_TYPES[it.category] ? String(it.category).toUpperCase() : (CONSISTENCY_TYPES[it.type] ? String(it.type).toUpperCase() : 'C');
    const severity = SEVERITIES.includes(it.severity) ? it.severity : '建议';
    const quote = toText(it.quote ?? it.conflict, 400);
    const evidence = toText(it.evidence ?? it.reference, 500);
    const description = toText(it.description ?? it.conflict, 500) || evidence || '（未描述冲突点）';
    const quoteVerified = Boolean(quote) && corpus.includes(stripWhitespace(quote));
    issues.push({
      type,
      typeLabel: CONSISTENCY_TYPES[type],
      category: type,
      severity,
      description,
      evidence,
      quote,
      location: toText(it.location, 60),
      suggestion: toText(it.suggestion, 500) || '（模型未给出具体修法，请人工判断）',
      quoteVerified,
    });
    if (issues.length >= 40) break;
  }
  const summary = toText(raw.summary, 400) || (issues.length === 0 ? '未发现一致性问题。' : `发现 ${issues.length} 个问题（其中需处理 ${issues.filter((i) => i.severity !== '建议').length} 个）。`);
  const blocking = issues.filter((i) => i.severity === '阻断').length;
  const needsFix = issues.filter((i) => i.severity === '需改').length;
  return {
    ok: blocking === 0 && needsFix === 0,
    issues,
    summary,
    counts: { blocking, needsFix, suggest: issues.length - blocking - needsFix },
  };
}

// ---------------------------------------------------------------------------
// 07 人物图鉴提取
// ---------------------------------------------------------------------------

function normalizeSource(v) {
  const s = toText(v, 20).toLowerCase();
  if (['bible', 'outline', 'written', '正文', '已写正文'].includes(s)) {
    if (s === '正文' || s === '已写正文') return 'written';
    return s;
  }
  return 'bible';
}

function sanitizeRelations(list, maxItems = 12) {
  const out = [];
  for (const r of Array.isArray(list) ? list : []) {
    if (!isObj(r)) continue;
    const withWho = toText(r.with ?? r.name ?? r.character, 40);
    const relation = toText(r.relation ?? r.description, 120);
    if (!withWho && !relation) continue;
    out.push({ with: withWho, relation });
    if (out.length >= maxItems) break;
  }
  return out;
}

export function sanitizeCharacterExtract(raw) {
  if (!isObj(raw)) throw badResponse('07 人物图鉴结果不是 JSON 对象');
  if (!Array.isArray(raw.characters)) throw badResponse('07 人物图鉴结果缺少 characters 数组');
  const characters = [];
  const seen = new Set();
  for (const c of raw.characters) {
    if (!isObj(c)) continue;
    const name = toText(c.name, 40);
    if (!name || seen.has(name)) continue;
    seen.add(name);
    characters.push({
      name,
      role: normalizeRole(c.role),
      identity: toText(c.identity, 120),
      appearance: toStrArray(c.appearance, { maxItems: 5, maxLen: 80 }),
      traits: toStrArray(c.traits, { maxItems: 6, maxLen: 30 }),
      motivation: toText(c.motivation, 200),
      flaw: toText(c.flaw, 200),
      speechTics: toText(c.speech_tics ?? c.speechTics, 160),
      speechExamples: toStrArray(c.speech_examples ?? c.speechExamples, { maxItems: 3, maxLen: 120 }),
      speechAvoid: toText(c.speech_avoid ?? c.speechAvoid, 120),
      relations: sanitizeRelations(c.relations),
      arc: toText(c.arc, 260),
      appearIn: toStrArray(c.appear_in ?? c.appearIn, { maxItems: 20, maxLen: 30 }),
      source: normalizeSource(c.source),
    });
    if (characters.length >= 30) break;
  }
  const suggestions = [];
  for (const s of Array.isArray(raw.bible_updates_suggested) ? raw.bible_updates_suggested : []) {
    if (!isObj(s)) continue;
    const character = toText(s.character, 40);
    const field = toText(s.field, 40);
    if (!character || !field) continue;
    suggestions.push({
      character,
      field,
      newValue: toText(typeof s.new_value === 'string' ? s.new_value : JSON.stringify(s.new_value ?? ''), 300),
      quote: toText(s.quote, 240),
      source: toText(s.source, 40),
    });
    if (suggestions.length >= 30) break;
  }
  return { characters, suggestions };
}

// ---------------------------------------------------------------------------
// 故事圣经增量更新 + 章节摘要
// ---------------------------------------------------------------------------

const FS_STATUSES = ['planned', 'planted', 'advanced', 'resolved'];
function normalizeForeshadowStatus(v) {
  const s = toText(v, 20).toLowerCase();
  if (FS_STATUSES.includes(s)) return s;
  const map = { 计划: 'planned', 待埋设: 'planned', 已埋设: 'planted', 埋设: 'planted', 推进: 'advanced', 已推进: 'advanced', 回收: 'resolved', 已回收: 'resolved', 揭开: 'resolved' };
  return map[s] || 'planted';
}

export function sanitizeBibleUpdate(raw, { chapterNumber = 1, chapterText = '' } = {}) {
  if (!isObj(raw)) throw badResponse('故事圣经更新结果不是 JSON 对象');
  const warnings = [];
  let chapterSummary = toText(raw.chapterSummary ?? raw.summary, 500);
  if (!chapterSummary) {
    const plain = String(chapterText || '').replace(/\s+/g, ' ').trim();
    chapterSummary = plain ? plain.slice(0, 140) + (plain.length > 140 ? '…' : '') : '（本章暂无摘要）';
    warnings.push('模型未返回章节摘要，已用正文开头自动截取');
  }
  const endingState = toText(raw.endingState, 300);
  const characters = [];
  for (const c of Array.isArray(raw.characters) ? raw.characters : []) {
    if (!isObj(c)) continue;
    const name = toText(c.name, 40);
    if (!name) continue;
    characters.push({
      name,
      currentState: toText(c.currentState ?? c.current_state, 300),
      appearIn: toStrArray(c.appear_in ?? c.appearIn, { maxItems: 20, maxLen: 30 }),
      plotFunction: toText(c.plotFunction ?? c.plot_function, 300),
      detailed: toText(c.detailed, 1200),
      appearance: toStrArray(c.appearance, { maxItems: 5, maxLen: 80 }),
      traits: toStrArray(c.traits, { maxItems: 6, maxLen: 30 }),
      relations: sanitizeRelations(c.relations),
      identity: toText(c.identity, 120),
      role: c.role ? normalizeRole(c.role) : '',
      source: normalizeSource(c.source || 'written'),
    });
    if (characters.length >= 30) break;
  }
  const timeline = [];
  for (const t of Array.isArray(raw.timeline) ? raw.timeline : []) {
    if (!isObj(t)) continue;
    const event = toText(t.event, 300);
    if (!event) continue;
    const ch = Number(t.chapter);
    timeline.push({
      time: toText(t.time, 80),
      event,
      chapter: Number.isInteger(ch) && ch >= 1 && ch <= 999 ? ch : chapterNumber,
    });
    if (timeline.length >= 40) break;
  }
  const foreshadowing = [];
  for (const f of Array.isArray(raw.foreshadowing) ? raw.foreshadowing : []) {
    if (!isObj(f)) continue;
    const content = toText(f.content, 240);
    if (!content) continue;
    foreshadowing.push({
      content,
      setupChapter: toText(f.setupChapter ?? f.setup, 30),
      revealChapter: toText(f.revealChapter ?? f.reveal, 30),
      status: normalizeForeshadowStatus(f.status),
    });
    if (foreshadowing.length >= 30) break;
  }
  const worldEntries = [];
  for (const w of Array.isArray(raw.worldEntries ?? raw.world_entries) ? (raw.worldEntries ?? raw.world_entries) : []) {
    if (!isObj(w)) continue;
    const title = toText(w.title, 80);
    const content = toText(w.content, 500);
    if (!title && !content) continue;
    worldEntries.push({ title: title || '设定', content });
    if (worldEntries.length >= 20) break;
  }
  return { chapterSummary, endingState, characters, timeline, foreshadowing, worldEntries, warnings };
}
