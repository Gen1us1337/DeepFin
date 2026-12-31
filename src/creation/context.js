import { BM25Index } from '../retrieval/bm25.js';
import { extractPlainText } from './contentMarkdown.js';

/**
 * 创作上下文装配器：把「口味档案 / 故事圣经 / 前情滚动摘要 / 例句检索 / 同人原书素材」
 * 按 04/05/06/08 提示词所需变量整理成有 token 上限的文本块。
 * 优先级由提示词固定：用户当前要求 > 本章大纲 > 圣经事实 > 前情 > 口味档案（默认偏好）> 例句/原作素材。
 */

function clip(text, max) {
  const s = String(text ?? '');
  return s.length > max ? s.slice(0, max) + '…' : s;
}

/** 压缩为单行并按 max 截断（口味档案/素材块内部用）。 */
function strip(text, max = 240) {
  return clip(String(text ?? '').replace(/\s+/g, ' ').trim(), max);
}

// ---------------------------------------------------------------------------
// 口味档案 → 文本
// ---------------------------------------------------------------------------

function formatBookProfileBlock(profile, meta, weight) {
  const lines = [];
  const w = weight && weight !== 1 ? `（权重 ×${weight}）` : '';
  lines.push(`【单书口味档案《${profile.bookTitle || profile.book || meta?.title || '未知书籍'}》】${w}`);
  if (profile.sample) lines.push('（示例数据，仅供演示）');
  lines.push(`总体：${strip(profile.overall, 300)}`);
  const layer = (label, entries, labelKey) => {
    const list = (entries || []).slice(0, 6).map((e) => `${e[labelKey] || ''}：${strip(e.conclusion, 90)}`).filter((s) => s.length > 2);
    if (list.length) lines.push(`${label}：${list.join('；')}`);
  };
  layer('文风', profile.style, 'dimension');
  layer('结构', profile.structure, 'aspect');
  layer('内容', profile.content, 'aspect');
  const avoids = (profile.avoids || []).slice(0, 5).map((e) => `${e.type || '雷点'}（${e.strength || '弱'}）`).filter(Boolean);
  if (avoids.length) lines.push(`雷点：${avoids.join('、')}`);
  const plots = (profile.plot_type_profiles || []).slice(0, 4).map((p) => `${p.type}（${strip(p.how_it_is_written, 70)}）`);
  if (plots.length) lines.push(`偏好情节类型：${plots.join('；')}`);
  if (profile.userSupplement) lines.push(`用户对本书的补充：${clip(profile.userSupplement, 200)}`);
  return lines.join('\n');
}

function formatGlobalBlock(view, weight) {
  const w = weight && weight !== 1 ? `（权重 ×${weight}）` : '';
  const lines = [`【全局「我的口味」】${w}`];
  if (view.sample) lines.push('（示例数据，仅供演示）');
  lines.push(`总体：${strip(view.summary, 300)}`);
  const fmt = (label, list, key) => {
    const arr = (list || []).slice(0, 6).map((e) => `${e[key]}${e.confidence ? `（${e.confidence}` : ''}${e.books ? `，${e.books} 本）` : (e.confidence ? '）' : '')}`);
    if (arr.length) lines.push(`${label}：${arr.join('、')}`);
  };
  fmt('文风偏好', view.style_prefs, 'pref');
  fmt('情节类型偏好', view.plot_type_prefs, 'type');
  fmt('内容偏好', view.content_prefs, 'pref');
  fmt('雷点/回避', view.avoids, 'type');
  if (view.userSupplement) lines.push(`用户全局补充：${clip(view.userSupplement, 240)}`);
  lines.push(strip(view.diversity_note, 80) || '以上是默认偏好，不是硬性限制');
  return lines.join('\n');
}

/**
 * 根据作品的 profileIds + profileWeights 组装口味档案文本（≤6000 字符）。
 * 'global' 表示全局「我的口味」；其它为单书档案的 bookId。缺失/无效档案跳过并收集 warnings。
 * @returns {Promise<{text:string, used:string[], warnings:string[], sample:boolean}>}
 */
export async function buildTasteProfileText({ project, globalTaste, bookStore }) {
  const blocks = [];
  const warnings = [];
  const used = [];
  let sample = false;
  const ids = Array.isArray(project.profileIds) ? project.profileIds : [];
  const weights = project.profileWeights && typeof project.profileWeights === 'object' ? project.profileWeights : {};
  for (const id of ids) {
    const weight = Number.isFinite(weights[id]) && weights[id] > 0 ? weights[id] : 1;
    if (id === 'global') {
      const view = await globalTaste.getView();
      if (!view.generatedAt) { warnings.push('全局「我的口味」尚未生成，已跳过'); continue; }
      blocks.push(formatGlobalBlock(view, weight));
      used.push('global');
      if (view.sample) sample = true;
    } else {
      try {
        const meta = await bookStore.getMeta(id);
        const profile = await bookStore.getProfile(id);
        if (!profile) { warnings.push(`书籍「${meta.title}」还没有口味档案，已跳过`); continue; }
        blocks.push(formatBookProfileBlock(profile, meta, weight));
        used.push(id);
        if (profile.sample) sample = true;
      } catch {
        warnings.push('所选口味档案对应的书籍已不存在，已跳过');
      }
    }
  }
  let text = blocks.join('\n\n');
  if (text.length > 6000) text = text.slice(0, 6000) + '\n…（口味档案过长已截断）';
  return { text, used, warnings, sample };
}

/** 该作品的档案选择是否含示例数据（决定例句检索是否包含示例例句）。 */
export async function projectUsesSampleTaste({ project, globalTaste, bookStore }) {
  const ids = Array.isArray(project.profileIds) ? project.profileIds : [];
  if (ids.includes('global')) {
    const view = await globalTaste.getView();
    if (view.generatedAt && view.sample) return true;
  }
  for (const id of ids) {
    if (id === 'global') continue;
    try {
      const p = await bookStore.getProfile(id);
      if (p?.sample) return true;
    } catch { /* ignore */ }
  }
  return false;
}

// ---------------------------------------------------------------------------
// 故事圣经 / 章节大纲 / 前情
// ---------------------------------------------------------------------------

export function chapterBriefText(chapter) {
  if (!chapter) return '';
  const n = (Number(chapter.index) || 0) + 1;
  return `第 ${n} 章《${chapter.title}》：本章目标：${chapter.goal || '（未填写）'}；关键事件：${chapter.keyEvent || '（未填写）'}；章末钩子：${chapter.endHook || '（未填写）'}`;
}

/** 紧凑版故事圣经（供 05/06/08/09 及对话回复作为事实依据），限制字符数。 */
export function formatStoryBibleText(bible, { maxChars = 5600, includeHistory = false } = {}) {
  if (!bible) return '';
  const compact = {
    storyCore: bible.storyCore,
    mainPlot: bible.mainPlot,
    characters: (bible.characters || []).map((c) => ({
      name: c.name, role: c.role, identity: c.identity, traits: c.traits, motivation: c.motivation, flaw: c.flaw,
      speechTics: c.speechTics, arc: c.arc, relations: c.relations, currentState: c.currentState,
      appearIn: c.appearIn, plotFunction: c.plotFunction, appearance: c.appearance, short: c.short, detailed: c.detailed ? clip(c.detailed, 300) : '',
    })),
    world: bible.world,
    timeline: (bible.timeline || []).slice(-30),
    foreshadowing: bible.foreshadowing || [],
  };
  let text = JSON.stringify(compact);
  if (text.length > maxChars) text = text.slice(0, maxChars) + '…（已截断）';
  return text;
}

/** 出场人物卡文本：选择大纲/用户要求提到的角色 + 主角（最多 5 人），避免全量塞入。 */
export function buildOnstageCharactersText(bible, chapter, userRequest = '', { maxChars = 1800 } = {}) {
  const chars = Array.isArray(bible?.characters) ? bible.characters : [];
  if (chars.length === 0) return '';
  const hay = `${chapter?.title || ''} ${chapter?.goal || ''} ${chapter?.keyEvent || ''} ${chapter?.endHook || ''} ${userRequest || ''}`;
  const chapterNo = (Number(chapter?.index) || 0) + 1;
  const picked = [];
  for (const c of chars) {
    const appear = Array.isArray(c.appearIn) && c.appearIn.some((a) => new RegExp(`第\\s*${chapterNo}\\s*章`).test(String(a)) || String(a).includes(`第${chapterNo}章`));
    const mentioned = c.name && hay.includes(c.name);
    if (appear || mentioned || c.role === '主角') picked.push(c);
  }
  // 主角优先，去重，最多 5 个
  const uniq = [];
  for (const c of picked) if (!uniq.some((x) => x.id === c.id || x.name === c.name)) uniq.push(c);
  uniq.sort((a, b) => (a.role === '主角' ? 0 : 1) - (b.role === '主角' ? 0 : 1));
  const lines = uniq.slice(0, 5).map((c) => {
    const parts = [];
    parts.push(`【${c.name}】${c.role || ''}${c.identity ? ` · ${c.identity}` : ''}`);
    if (c.appearance?.length) parts.push(`外貌：${c.appearance.join('；')}`);
    if (c.traits?.length) parts.push(`性格：${c.traits.join('、')}`);
    if (c.motivation) parts.push(`动机：${c.motivation}`);
    if (c.flaw) parts.push(`弱点：${c.flaw}`);
    if (c.speechTics) parts.push(`口癖：${c.speechTics}`);
    if (c.currentState) parts.push(`当前状态：${c.currentState}`);
    if (c.relations?.length) parts.push(`关系：${c.relations.map((r) => `${r.with}（${r.relation}）`).join('、')}`);
    if (c.arc) parts.push(`弧线：${c.arc}`);
    return '- ' + parts.join('；');
  });
  return clip(lines.join('\n'), maxChars);
}

/** 本章相关伏笔（按章节号匹配 setup/reveal，最多 6 条）。 */
export function buildRelevantForeshadowingText(bible, chapter) {
  const list = Array.isArray(bible?.foreshadowing) ? bible.foreshadowing : [];
  if (list.length === 0) return '';
  const n = (Number(chapter?.index) || 0) + 1;
  const re = new RegExp(`第\\s*${n}\\s*章`);
  const picked = list.filter((f) => re.test(String(f.setupChapter || f.setup || '')) || re.test(String(f.revealChapter || f.reveal || '')) || f.status === 'planted' || f.status === 'advanced');
  const out = (picked.length ? picked : list).slice(0, 6).map((f) => `- [${f.status || 'planned'}] ${f.content}（埋设：${f.setupChapter || f.setup || '未定'}；回收：${f.revealChapter || f.reveal || '未定'}）`);
  return out.join('\n');
}

/** 世界观规则文本（按需注入，≤1200 字符）。 */
export function buildWorldRulesText(bible, { maxChars = 1200 } = {}) {
  const w = bible?.world;
  if (!w) return '';
  const lines = [];
  if (w.era) lines.push(`时代背景：${w.era}`);
  if (w.powerSystem || w.power_system) lines.push(`力量体系：${w.powerSystem || w.power_system}`);
  if (w.rules?.length) lines.push(`核心规则：${w.rules.join('；')}`);
  if (w.locations?.length) lines.push(`关键地点：${w.locations.join('、')}`);
  if (w.taboos?.length) lines.push(`禁忌红线：${w.taboos.join('；')}`);
  for (const e of (w.entries || []).slice(0, 6)) lines.push(`${e.title}：${e.content}`);
  return clip(lines.join('\n'), maxChars);
}

/**
 * 前情摘要（前情滚动摘要 + 最近几章摘要 + 上一章结尾）。
 * @param {object} p
 * @param {object[]} p.chapters 全部章节（含 content）
 * @param {object} p.summary summary.json 内容
 * @param {number} p.currentIndex 当前要写/改的章节 index（0 起始）
 * @param {number} [p.recentCount=3]
 * @param {number} [p.previousEndingChars=800]
 */
export function buildRecap({ chapters = [], summary = null, currentIndex = 0, recentCount = 3, previousEndingChars = 800 }) {
  const parts = [];
  const byIndex = new Map();
  for (const c of chapters) byIndex.set(c.index, c);
  if (summary?.bookSummary) parts.push(`【全书前情】${clip(summary.bookSummary, 500)}`);
  const summaries = (summary?.chapterSummaries || []).filter((s) => Number.isInteger(s.index) && s.index < currentIndex).sort((a, b) => a.index - b.index).slice(-recentCount);
  if (summaries.length) {
    parts.push('【最近章节摘要】\n' + summaries.map((s) => `第 ${s.index + 1} 章${s.title ? ` ${s.title}` : ''}：${clip(s.summary, 220)}${s.endingState ? `（章末：${clip(s.endingState, 120)}）` : ''}`).join('\n'));
  }
  if (currentIndex > 0) {
    const prev = byIndex.get(currentIndex - 1);
    if (prev?.content) {
      const trimmed = extractPlainText(prev.content);
      const tail = trimmed.length > previousEndingChars ? trimmed.slice(-previousEndingChars) : trimmed;
      parts.push(`【上一章结尾（第 ${currentIndex} 章 ${prev.title || ''}）】\n${tail}`);
    }
  }
  if (parts.length === 0) return '这是第一章（或尚无已写正文），暂无前情。';
  return parts.join('\n\n');
}

// ---------------------------------------------------------------------------
// 例句检索 / 同人原书素材
// ---------------------------------------------------------------------------

/**
 * 检索口味例句（auto 模式：有向量走混合，否则本地 BM25；失败回退 local，再失败返回空）。
 * S3：传入 sceneType 时优先检索同场景例句（达到 2 条即止）；不足 2 条时用通用检索补齐（不重复）。
 * @returns {Promise<{items:object[], mode:string|null, warning?:object, error?:string, sceneTypeApplied?:string|null, sceneTypeMatched?:number}>}
 */
export async function retrieveExamples({ exampleSearch, query, limit = 4, includeSample = false, sceneType = null }) {
  const q = String(query || '').trim().slice(0, 500);
  if (!exampleSearch || !q) return { items: [], mode: null, sceneTypeApplied: sceneType || null, sceneTypeMatched: 0 };
  const tryModes = async (extra) => {
    try {
      const res = await exampleSearch.search({ q, mode: 'auto', limit, includeSample, ...extra });
      return { items: res.items || [], mode: res.mode, warning: res.warning };
    } catch (firstErr) {
      try {
        const res = await exampleSearch.search({ q, mode: 'local', limit, includeSample, ...extra });
        return { items: res.items || [], mode: res.mode, error: String(firstErr?.message || firstErr) };
      } catch (err) {
        return { items: [], mode: null, error: String(err?.message || err) };
      }
    }
  };
  if (sceneType) {
    const same = await tryModes({ sceneType });
    const sameItems = same.items || [];
    if (sameItems.length >= Math.min(limit, 2)) {
      return { items: sameItems.slice(0, limit), mode: same.mode, warning: same.warning, sceneTypeApplied: sceneType, sceneTypeMatched: sameItems.length };
    }
    const general = await tryModes({});
    const merged = [...sameItems];
    const seen = new Set(merged.map((i) => i.id || i.text));
    for (const it of general.items || []) {
      if (seen.has(it.id || it.text)) continue;
      merged.push(it); seen.add(it.id || it.text);
      if (merged.length >= limit) break;
    }
    return {
      items: merged.slice(0, limit), mode: general.mode || same.mode, warning: general.warning || same.warning,
      error: general.error || same.error, sceneTypeApplied: sceneType, sceneTypeMatched: sameItems.length,
    };
  }
  const res = await tryModes({});
  return { items: res.items, mode: res.mode, warning: res.warning, error: res.error, sceneTypeApplied: null, sceneTypeMatched: 0 };
}

/** 把检索到的例句整理为「仅风格参照」文本（2~4 条，最多 maxChars）。 */
export function formatExamplesForPrompt(items = [], { maxChars = 700 } = {}) {
  const lines = [];
  for (const it of items.slice(0, 4)) {
    const scene = it.sceneType && it.sceneType !== '其他' ? `${it.sceneType}·` : '';
    const kind = it.kind === 'plot_type' ? `情节·${it.type}` : `${it.kind || '文风'}·${it.type || ''}`;
    lines.push(`- （${scene}${kind}）${clip(strip(it.bookTitle, 30) ? `${strip(it.text, 140)}「${strip(it.bookTitle, 20)}」` : strip(it.text, 160), 170)}`);
  }
  return clip(lines.join('\n'), maxChars);
}

/**
 * S6：若当前章 / 大纲 / 视角设定提到某个「视角或角色口吻」档案的 name，则注入其口吻特征与例句。
 * 只读取作品引用（profileIds，不含 global）的口味档案；无匹配返回 ''。
 * @returns {Promise<string>} ≤ maxChars 的文本块
 */
export async function buildPovStylesContext({ project, chapter, userRequest = '', bookStore, maxChars = 900 }) {
  const ids = Array.isArray(project?.profileIds) ? project.profileIds.filter((x) => x && x !== 'global') : [];
  if (ids.length === 0 || !bookStore) return '';
  const haystack = [chapter?.title, chapter?.goal, chapter?.keyEvent, chapter?.notes, project?.perspective, userRequest].filter(Boolean).join('\n');
  if (!haystack.trim()) return '';
  const lines = [];
  for (const id of ids) {
    let profile = null;
    try { profile = await bookStore.getProfile(id); } catch { profile = null; }
    for (const v of Array.isArray(profile?.povStyles) ? profile.povStyles : []) {
      if (!v?.name || !haystack.includes(v.name)) continue;
      lines.push(`【${v.type === 'pov' ? '叙述视角' : '角色口吻'}·${v.name}】${strip(v.description, 120)}`);
      for (const q of (v.examples || []).slice(0, 2)) lines.push(`- 例句：“${strip(q.text, 90)}”${q.source ? ` —— ${strip(q.source, 20)}` : ''}`);
      if (lines.length >= 8) break;
    }
    if (lines.length >= 8) break;
  }
  if (lines.length === 0) return '';
  return clip(`【视角 / 角色口吻参照（来自口味档案；仅用于对齐人称与语气，勿照抄）】\n${lines.join('\n')}`, maxChars);
}

/** 读取同人来源书（meta、chapters、可选 profile）；不存在返回 null。 */
export async function loadSourceBook({ bookStore, bookId }) {
  if (!bookId) return null;
  try {
    const meta = await bookStore.getMeta(bookId);
    const chapters = await bookStore.getChapters(bookId);
    let profile = null;
    try { profile = await bookStore.getProfile(bookId); } catch { profile = null; }
    return { meta, chapters, profile };
  } catch {
    return null;
  }
}

/** 04 用：同人模式的原书材料（简介/人物与情节类型 + 各章开头节选），原创模式返回 ''. */
export function buildSourceRefsForOutline(sourceBook, { maxChars = 2600 } = {}) {
  if (!sourceBook) return '';
  const { meta, chapters, profile } = sourceBook;
  const lines = [];
  lines.push(`原书：《${meta.title}》${meta.author ? `（${meta.author}）` : ''}，共 ${chapters.length} 章，约 ${meta.charCount || 0} 字。`);
  if (profile) {
    lines.push(`原书口味档案总体：${clip(strip(profile.overall, 200), 220)}`);
    if (profile.plot_type_profiles?.length) lines.push(`原书情节类型：${profile.plot_type_profiles.slice(0, 5).map((p) => p.type).join('、')}`);
    for (const key of ['style', 'structure', 'content']) {
      const arr = (profile[key] || []).slice(0, 3).map((e) => strip(e.conclusion, 80));
      if (arr.length) lines.push(`${meta.title}${key === 'style' ? '文风' : key === 'structure' ? '结构' : '内容'}：${arr.join('；')}`);
    }
  }
  lines.push('原书正文节选：');
  for (let i = 0; i < Math.min(chapters.length, 3); i++) {
    const c = chapters[i];
    lines.push(`【第 ${c.index + 1} 章 ${c.title}】${clip(strip(extractPlainText(c.content), 100000), 520)}`);
  }
  return clip(lines.join('\n'), maxChars);
}

/** 把原书章节切成 ~400 字段落/段落组，供 BM25 检索同人相关片段。 */
function splitPassages(chapters, { targetChars = 420, maxPassages = 600 } = {}) {
  const out = [];
  for (const ch of chapters) {
    const paras = extractPlainText(ch.content).split(/\n+/).map((p) => p.trim()).filter(Boolean);
    let buf = '';
    const flush = () => {
      if (buf.trim()) out.push({ chapterIndex: ch.index, chapterTitle: ch.title, text: buf.trim() });
      buf = '';
    };
    for (const p of paras) {
      if (buf && buf.length + p.length + 1 > targetChars) flush();
      if (p.length > targetChars * 1.5) {
        flush();
        let rest = p;
        while (rest.length > 0 && out.length < maxPassages) {
          out.push({ chapterIndex: ch.index, chapterTitle: ch.title, text: rest.slice(0, targetChars) });
          rest = rest.slice(targetChars);
        }
        continue;
      }
      buf += (buf ? '\n' : '') + p;
      if (out.length >= maxPassages) break;
    }
    flush();
    if (out.length >= maxPassages) break;
  }
  return out.slice(0, maxPassages);
}

/**
 * 05 用：按当前章大纲/用户要求从同人原书检索相关原文片段（BM25 top 2~3，≤maxChars）。
 * 没有任何匹配时回退原书开头 2 段。
 */
export function buildSourcePassagesForChapter(sourceBook, query, { limit = 3, maxChars = 1500 } = {}) {
  if (!sourceBook || !sourceBook.chapters?.length) return '';
  const passages = splitPassages(sourceBook.chapters);
  if (passages.length === 0) return '';
  const idx = new BM25Index();
  passages.forEach((p, i) => idx.add({ id: `p${i}`, text: p.text }));
  const hits = idx.search(String(query || ''), { limit });
  const chosen = [];
  const seen = new Set();
  for (const h of hits) {
    const i = Number(String(h.id).slice(1));
    if (Number.isInteger(i) && passages[i] && !seen.has(i)) { seen.add(i); chosen.push(passages[i]); }
  }
  if (chosen.length === 0) chosen.push(...passages.slice(0, 2));
  const lines = chosen.map((p) => `【原书第 ${p.chapterIndex + 1} 章 ${p.chapterTitle}·节选】${p.text}`);
  return clip(lines.join('\n\n'), maxChars);
}

/** 拼接同人章节素材：相关原文片段 + 原书简介与原口味（若来源书已有分析）。 */
export function buildFanficChapterSourceRefs({ sourceBook, query, maxChars = 1700 }) {
  if (!sourceBook) return '';
  const parts = [];
  parts.push(`原书《${sourceBook.meta.title}》${sourceBook.meta.author ? `（${sourceBook.meta.author}）` : ''}；沿用原书人物与世界观，不得与原书硬设定冲突。`);
  if (sourceBook.profile?.overall) parts.push(`原书口味：${clip(strip(sourceBook.profile.overall, 150), 200)}`);
  const passages = buildSourcePassagesForChapter(sourceBook, query, { limit: 2, maxChars: Math.max(600, maxChars - 350) });
  if (passages) parts.push(passages);
  return clip(parts.join('\n'), maxChars);
}
