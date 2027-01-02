import { AppError, ErrorCodes } from '../core/errors.js';
import { newId } from '../core/ids.js';
import { buildBibleUpdateMessages, buildBibleFullUpdateMessages } from './prompts.js';
import { buildRecap, formatStoryBibleText, formatOutlineComplete } from './context.js';
import { parseBibleFullUpdateText } from './bibleUpdateFormat.js';
import { extractPlainText } from './contentMarkdown.js';
import {
  sanitizeBibleUpdate, toText, toStrArray, stripWhitespace,
} from './validate.js';

const CHARACTER_TEXT_LIMITS = {
  identity: 120, motivation: 200, flaw: 200, speechTics: 160, speechAvoid: 120, arc: 260, short: 160, detailed: 1600, currentState: 300, plotFunction: 300,
};

function normalizeRole(role) {
  const r = toText(role, 20);
  if (/主角|男主|女主/.test(r)) return '主角';
  if (/对手|反派|敌人/.test(r)) return '对手';
  if (/配角|伙伴|盟友/.test(r)) return '核心配角';
  if (r === '其他') return '其他';
  return r || '核心配角';
}

function normalizeRelations(list) {
  const out = [];
  for (const r of Array.isArray(list) ? list : []) {
    if (!r || typeof r !== 'object') continue;
    const withWho = toText(r.with ?? r.name, 40);
    const relation = toText(r.relation ?? r.description, 120);
    if (!withWho && !relation) continue;
    const existing = out.find((x) => x.with === withWho);
    if (existing) { if (relation && !existing.relation.includes(relation)) existing.relation = `${existing.relation}；${relation}`.slice(0, 200); }
    else out.push({ with: withWho, relation });
    if (out.length >= 16) break;
  }
  return out;
}

/** 生成默认的简介/详述/剧情作用（模型没给时用）。 */
function deriveCharacterText(c) {
  const short = c.short || [c.identity, c.motivation].filter(Boolean).join('；') || `${c.role || '角色'}：${c.name}`;
  const detailedParts = [];
  if (c.identity) detailedParts.push(`身份：${c.identity}`);
  if (c.appearance?.length) detailedParts.push(`外貌：${c.appearance.join('；')}`);
  if (c.traits?.length) detailedParts.push(`性格：${c.traits.join('、')}`);
  if (c.motivation) detailedParts.push(`动机：${c.motivation}`);
  if (c.flaw) detailedParts.push(`弱点：${c.flaw}`);
  if (c.speechTics) detailedParts.push(`口癖：${c.speechTics}`);
  if (Array.isArray(c.speechExamples) && c.speechExamples.length) detailedParts.push(`口吻示范：${c.speechExamples.map((x) => `「${x}」`).join(' ')}`);
  if (c.speechAvoid) detailedParts.push(`禁用腔调：${c.speechAvoid}`);
  if (c.arc) detailedParts.push(`成长弧线：${c.arc}`);
  if (c.relations?.length) detailedParts.push(`关系：${c.relations.map((r) => `${r.with}（${r.relation}）`).join('、')}`);
  const detailed = c.detailed || detailedParts.join('；');
  const plotFunction = c.plotFunction || `${c.role || '角色'}${c.motivation ? `：${c.motivation}` : ''}`;
  return { short: toText(short, CHARACTER_TEXT_LIMITS.short), detailed: toText(detailed, CHARACTER_TEXT_LIMITS.detailed), plotFunction: toText(plotFunction, CHARACTER_TEXT_LIMITS.plotFunction) };
}

/**
 * 规范化人物记录。base 传入时保留 id/image/imageHistory/createdAt 等已有信息。
 */
export function normalizeCharacter(raw = {}, base = null, nowIso = new Date().toISOString()) {
  const name = toText(raw.name ?? base?.name, 40);
  if (!name) throw new AppError(ErrorCodes.VALIDATION_ERROR, '人物姓名不能为空', { status: 400, details: { field: 'name' } });
  const role = normalizeRole(raw.role ?? base?.role);
  const pick = (key, max) => {
    const v = raw[key];
    if (v === undefined) return base?.[key] || '';
    return toText(v, max);
  };
  const createdAt = base?.createdAt || nowIso;
  const c = {
    id: base?.id || (typeof raw.id === 'string' && /^[A-Za-z0-9_-]{2,80}$/.test(raw.id) ? raw.id : newId('ch', 4)),
    name,
    role,
    identity: pick('identity', CHARACTER_TEXT_LIMITS.identity),
    appearance: raw.appearance !== undefined ? toStrArray(raw.appearance, { maxItems: 6, maxLen: 80 }) : (base?.appearance || []),
    traits: raw.traits !== undefined ? toStrArray(raw.traits, { maxItems: 8, maxLen: 30 }) : (base?.traits || []),
    motivation: pick('motivation', CHARACTER_TEXT_LIMITS.motivation),
    flaw: pick('flaw', CHARACTER_TEXT_LIMITS.flaw),
    speechTics: raw.speechTics !== undefined ? toText(raw.speechTics, CHARACTER_TEXT_LIMITS.speechTics) : (raw.speech_tics !== undefined ? toText(raw.speech_tics, CHARACTER_TEXT_LIMITS.speechTics) : (base?.speechTics || '')),
    speechExamples: raw.speechExamples !== undefined ? toStrArray(raw.speechExamples, { maxItems: 3, maxLen: 120 }) : (raw.speech_examples !== undefined ? toStrArray(raw.speech_examples, { maxItems: 3, maxLen: 120 }) : (base?.speechExamples || [])),
    speechAvoid: pick('speechAvoid', CHARACTER_TEXT_LIMITS.speechAvoid) || (raw.speech_avoid !== undefined ? toText(raw.speech_avoid, CHARACTER_TEXT_LIMITS.speechAvoid) : ''),
    arc: pick('arc', CHARACTER_TEXT_LIMITS.arc),
    relations: raw.relations !== undefined ? normalizeRelations(raw.relations) : (base?.relations || []),
    appearIn: raw.appearIn !== undefined ? toStrArray(raw.appearIn, { maxItems: 30, maxLen: 30 }) : (raw.appear_in !== undefined ? toStrArray(raw.appear_in, { maxItems: 30, maxLen: 30 }) : (base?.appearIn || [])),
    source: toText(raw.source ?? base?.source ?? 'outline', 20) || 'outline',
    short: raw.short !== undefined ? toText(raw.short, CHARACTER_TEXT_LIMITS.short) : (base?.short || ''),
    detailed: raw.detailed !== undefined ? toText(raw.detailed, CHARACTER_TEXT_LIMITS.detailed) : (base?.detailed || ''),
    currentState: raw.currentState !== undefined ? toText(raw.currentState, CHARACTER_TEXT_LIMITS.currentState) : (raw.current_state !== undefined ? toText(raw.current_state, CHARACTER_TEXT_LIMITS.currentState) : (base?.currentState || '')),
    plotFunction: raw.plotFunction !== undefined ? toText(raw.plotFunction, CHARACTER_TEXT_LIMITS.plotFunction) : (raw.plot_function !== undefined ? toText(raw.plot_function, CHARACTER_TEXT_LIMITS.plotFunction) : (base?.plotFunction || '')),
    image: base?.image || null,
    imageHistory: Array.isArray(base?.imageHistory) ? base.imageHistory : [],
    createdAt,
    updatedAt: nowIso,
  };
  const derived = deriveCharacterText(c);
  if (!c.short) c.short = derived.short;
  if (!c.detailed) c.detailed = derived.detailed;
  if (!c.plotFunction) c.plotFunction = derived.plotFunction;
  return c;
}

function historyEntry(source, summary, changes = [], extra = {}) {
  return { id: newId('bh', 3), at: new Date().toISOString(), source, summary, changes, ...extra };
}

/** 由章节标题列表推断人物出场章节（简单按名字在章节目标/事件/标题中出现）。 */
function inferAppearIn(name, outline) {
  const out = [];
  if (!name || !outline?.volumes) return out;
  let fallbackIndex = 0;
  for (const vol of outline.volumes) {
    for (const ch of vol.chapters || []) {
      const n = Number.isInteger(ch.index) ? ch.index + 1 : fallbackIndex + 1;
      fallbackIndex++;
      const hay = `${ch.title || ''} ${ch.goal || ''} ${ch.keyEvent || ''} ${ch.endHook || ''}`;
      if (hay.includes(name)) out.push(`第 ${n} 章`);
      if (out.length >= 20) break;
    }
  }
  return out;
}

/**
 * 由 04 清洗后的结果构建故事圣经（保留已有圣经的图片/历史/手动字段可选）。
 */
export function buildBibleFromOutline({ projectId, outline, existingBible = null, nowIso = new Date().toISOString() }) {
  const prev = existingBible || null;
  const prevChars = new Map((prev?.characters || []).map((c) => [c.name, c]));
  const characters = (outline.characters || []).map((c) => {
    const base = prevChars.get(c.name) || null;
    const rec = normalizeCharacter({
      name: c.name, role: c.role, identity: c.identity, appearance: c.appearance, traits: c.traits,
      motivation: c.motivation, flaw: c.flaw, speechTics: c.speechTics, speechExamples: c.speechExamples, speechAvoid: c.speechAvoid, arc: c.arc,
      source: 'outline', currentState: base?.currentState || '故事开始前',
      relations: base?.relations || [], appearIn: base?.appearIn?.length ? base.appearIn : inferAppearIn(c.name, outline),
      short: '', detailed: '', plotFunction: '',
    }, base, nowIso);
    if (!rec.short) rec.short = [c.identity, c.motivation].filter(Boolean).join('；').slice(0, 160) || rec.name;
    return rec;
  });
  const foreshadowing = (outline.foreshadowing || []).map((f) => ({
    id: newId('fs', 3), content: f.content, setupChapter: f.setup || '', revealChapter: f.reveal || '', status: f.status || 'planned',
  }));
  return {
    schemaVersion: 1,
    projectId,
    revision: (prev?.revision || 0) + 1,
    updatedAt: nowIso,
    storyCore: { ...(outline.storyCore || {}) },
    mainPlot: { ...(outline.mainPlot || {}) },
    characters,
    world: {
      era: outline.world?.era || '', rules: outline.world?.rules || [], powerSystem: outline.world?.powerSystem || '',
      locations: outline.world?.locations || [], taboos: outline.world?.taboos || [],
      entries: Array.isArray(prev?.world?.entries) ? prev.world.entries : [],
    },
    timeline: Array.isArray(prev?.timeline) ? prev.timeline : [],
    foreshadowing,
    history: [...(prev?.history || []), historyEntry('outline_generate', '由 04 大纲生成初始化故事圣经', [
      { type: 'story_core', detail: '故事核心/主线框架写入' },
      { type: 'characters', detail: `初始化 ${characters.length} 位人物卡` },
      { type: 'world', detail: '世界观设定写入' },
      { type: 'foreshadowing', detail: `初始化 ${foreshadowing.length} 条伏笔` },
    ])].slice(-50),
  };
}

/** 合并故事圣经增量更新（清洗后的 sanitizeBibleUpdate 结果），返回 {bible, changes}。原位修改 bible。 */
export function mergeBibleUpdate(bible, update, { chapter = null, source = 'auto_update', nowIso = new Date().toISOString() } = {}) {
  const changes = [];
  const chars = Array.isArray(bible.characters) ? bible.characters : (bible.characters = []);
  for (const u of update.characters || []) {
    let target = chars.find((c) => c.name === u.name);
    const chapterLabel = chapter ? `第 ${(Number(chapter.index) || 0) + 1} 章` : '';
    if (!target) {
      target = normalizeCharacter({
        name: u.name, role: u.role || '核心配角', identity: u.identity || '', appearance: u.appearance, traits: u.traits,
        relations: u.relations, currentState: u.currentState, plotFunction: u.plotFunction, detailed: u.detailed,
        speechExamples: u.speechExamples, speechAvoid: u.speechAvoid,
        appearIn: u.appearIn.length ? u.appearIn : (chapterLabel ? [chapterLabel] : []), source: 'written',
      }, null, nowIso);
      chars.push(target);
      changes.push({ type: 'character_added', target: u.name, detail: '正文中出现的新人物，已加入故事圣经' });
      continue;
    }
    const before = JSON.stringify([target.currentState, target.plotFunction, target.detailed, target.appearance, target.traits, target.relations, target.appearIn]);
    if (u.currentState) target.currentState = u.currentState;
    if (u.plotFunction) target.plotFunction = u.plotFunction;
    if (u.detailed) target.detailed = u.detailed;
    if (u.identity && !target.identity) target.identity = u.identity;
    if (u.appearance?.length) target.appearance = [...new Set([...(target.appearance || []), ...u.appearance])].slice(0, 8);
    if (u.traits?.length) target.traits = [...new Set([...(target.traits || []), ...u.traits])].slice(0, 10);
    if (u.relations?.length) {
      const rels = Array.isArray(target.relations) ? target.relations : (target.relations = []);
      for (const r of u.relations) {
        const ex = rels.find((x) => x.with === r.with);
        if (ex) ex.relation = r.relation || ex.relation; else rels.push(r);
      }
    }
    const appear = new Set(Array.isArray(target.appearIn) ? target.appearIn : (target.appearIn = []));
    for (const a of u.appearIn || []) appear.add(a);
    if (chapterLabel) appear.add(chapterLabel);
    target.appearIn = [...appear].slice(0, 30);
    target.updatedAt = nowIso;
    const after = JSON.stringify([target.currentState, target.plotFunction, target.detailed, target.appearance, target.traits, target.relations, target.appearIn]);
    if (before !== after) changes.push({ type: 'character_updated', target: u.name, detail: chapterLabel ? `${chapterLabel}后更新当前状态/出场/详述` : '更新人物信息' });
  }

  const timeline = Array.isArray(bible.timeline) ? bible.timeline : (bible.timeline = []);
  for (const t of update.timeline || []) {
    const dup = timeline.find((x) => x.event === t.event && Number(x.chapter) === Number(t.chapter));
    if (dup) { if (t.time && !dup.time) dup.time = t.time; continue; }
    timeline.push({ id: newId('tl', 3), time: t.time, event: t.event, chapter: t.chapter });
    changes.push({ type: 'timeline_added', target: `第 ${t.chapter} 章`, detail: t.event.slice(0, 80) });
    if (timeline.length > 300) timeline.splice(0, timeline.length - 300);
  }

  const fores = Array.isArray(bible.foreshadowing) ? bible.foreshadowing : (bible.foreshadowing = []);
  for (const f of update.foreshadowing || []) {
    const key = stripWhitespace(f.content);
    let target = fores.find((x) => stripWhitespace(x.content) === key);
    if (!target) {
      target = fores.find((x) => key.length > 4 && (stripWhitespace(x.content).includes(key) || key.includes(stripWhitespace(x.content))));
    }
    if (target) {
      const before = `${target.status}|${target.revealChapter || ''}`;
      if (f.status) target.status = f.status;
      if (f.revealChapter) target.revealChapter = f.revealChapter;
      if (f.setupChapter && !target.setupChapter) target.setupChapter = f.setupChapter;
      if (`${target.status}|${target.revealChapter || ''}` !== before) changes.push({ type: 'foreshadowing_updated', target: target.content.slice(0, 40), detail: `${target.status}${target.revealChapter ? `，回收：${target.revealChapter}` : ''}` });
    } else {
      fores.push({ id: newId('fs', 3), content: f.content, setupChapter: f.setupChapter || (chapter ? `第 ${(Number(chapter.index) || 0) + 1} 章` : ''), revealChapter: f.revealChapter || '', status: f.status || 'planted' });
      changes.push({ type: 'foreshadowing_added', target: f.content.slice(0, 40), detail: f.status || 'planted' });
      if (fores.length > 80) fores.splice(0, fores.length - 80);
    }
  }

  const world = bible.world || (bible.world = { era: '', rules: [], powerSystem: '', locations: [], taboos: [], entries: [] });
  if (!Array.isArray(world.entries)) world.entries = [];
  for (const e of update.worldEntries || []) {
    const ex = world.entries.find((x) => x.title === e.title);
    if (ex) { if (ex.content !== e.content) { ex.content = e.content; changes.push({ type: 'world_updated', target: e.title, detail: '更新世界观设定条目' }); } }
    else { world.entries.push({ title: e.title, content: e.content, chapter: chapter ? (Number(chapter.index) || 0) + 1 : null }); changes.push({ type: 'world_added', target: e.title, detail: '新增世界观设定条目' }); }
    if (world.entries.length > 100) world.entries.splice(0, world.entries.length - 100);
  }

  bible.updatedAt = nowIso;
  bible.revision = (Number(bible.revision) || 1) + 1;
  const chapterLabel = chapter ? `第 ${(Number(chapter.index) || 0) + 1} 章` : '';
  if (!Array.isArray(bible.history)) bible.history = [];
  bible.history.push(historyEntry(source, chapterLabel ? `${chapterLabel}写后自动更新故事圣经` : '更新故事圣经', changes, chapter ? { chapterId: chapter.id, chapterNumber: chapter.index + 1 } : {}));
  if (bible.history.length > 50) bible.history.splice(0, bible.history.length - 50);
  return { bible, changes };
}

/** 合并章节摘要到滚动摘要 summary（原位修改）。 */
export function upsertChapterSummary(summary, { chapter, chapterSummary, endingState }) {
  const list = Array.isArray(summary.chapterSummaries) ? summary.chapterSummaries : [];
  const rec = {
    chapterId: chapter.id, index: chapter.index, title: chapter.title,
    summary: toText(chapterSummary, 400), endingState: toText(endingState, 240),
  };
  const idx = list.findIndex((s) => s.chapterId === chapter.id);
  if (idx >= 0) list[idx] = rec; else list.push(rec);
  list.sort((a, b) => a.index - b.index);
  summary.chapterSummaries = list;
  const recent = list.slice(-6).map((s) => `第 ${s.index + 1} 章《${s.title}》：${s.summary}`);
  summary.bookSummary = recent.join('\n').slice(0, 1500);
  return summary;
}

/** 本地兜底摘要（当自动更新关闭或 LLM 失败时）：取正文开头与结尾。 */
export function localSummaryFromChapter(chapter) {
  const plain = extractPlainText(chapter.content || '').replace(/\s+/g, ' ').trim();
  if (!plain) return { chapterSummary: '', endingState: '' };
  const chapterSummary = plain.slice(0, 140) + (plain.length > 140 ? '…' : '');
  const endingState = plain.slice(-110);
  return { chapterSummary, endingState };
}

/**
 * 故事圣经服务：手动读取/编辑、依据最新章节自动增量更新（06/07 之外的配套 JSON 提示词）与滚动摘要维护。
 */
export class BibleService {
  /**
   * @param {object} deps
   * @param {import('../storage/projectStore.js').ProjectStore} deps.store
   * @param {import('../models/llm.js').LLMAdapter} deps.llm
   * @param {import('../config/settings.js').SettingsStore} deps.settings
   * @param {import('../core/lock.js').KeyedLock} deps.lock
   * @param {object} [deps.logger]
   * @param {() => Date} [deps.now]
   */
  constructor({ store, llm, settings, lock, tasks = null, logger, now = () => new Date() }) {
    this.store = store;
    this.llm = llm;
    this.settings = settings;
    this.lock = lock;
    this.tasks = tasks;
    this.logger = logger;
    this.now = now;
  }

  async getBible(projectId) {
    return this.store.getBible(projectId);
  }

  /** 04 大纲生成后由 OutlineService 调用；替换圣经核心字段并保留旧历史/图片。 */
  async buildFromOutline(projectId, outline, existingBible = null) {
    const nowIso = this.now().toISOString();
    const next = buildBibleFromOutline({ projectId, outline, existingBible, nowIso });
    await this.store.saveBible(projectId, next);
    return next;
  }

  /**
   * 手动覆盖故事圣经（PUT）。只更新出现的字段；保留人物图片与历史。
   */
  async updateManual(projectId, patch) {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
      throw new AppError(ErrorCodes.VALIDATION_ERROR, '请求体必须是对象', { status: 400, details: { field: 'body' } });
    }
    const allowed = ['storyCore', 'mainPlot', 'characters', 'world', 'timeline', 'foreshadowing'];
    for (const key of Object.keys(patch)) {
      if (!allowed.includes(key)) throw new AppError(ErrorCodes.VALIDATION_ERROR, `不支持修改字段：${key}`, { status: 400, details: { field: key } });
    }
    return this.store.mutateBible(projectId, (bible) => {
      const nowIso = this.now().toISOString();
      const changed = [];
      if (patch.storyCore !== undefined) {
        if (!patch.storyCore || typeof patch.storyCore !== 'object') throw new AppError(ErrorCodes.VALIDATION_ERROR, 'storyCore 必须是对象', { status: 400 });
        bible.storyCore = { ...(bible.storyCore || {}), ...pickTextFields(patch.storyCore, ['logline', 'theme', 'hook'], 300) };
        changed.push('storyCore');
      }
      if (patch.mainPlot !== undefined) {
        if (!patch.mainPlot || typeof patch.mainPlot !== 'object') throw new AppError(ErrorCodes.VALIDATION_ERROR, 'mainPlot 必须是对象', { status: 400 });
        bible.mainPlot = { ...(bible.mainPlot || {}), ...pickTextFields(patch.mainPlot, ['inciting', 'turn1', 'midpoint', 'turn2', 'climax', 'ending'], 500) };
        changed.push('mainPlot');
      }
      if (patch.characters !== undefined) {
        if (!Array.isArray(patch.characters)) throw new AppError(ErrorCodes.VALIDATION_ERROR, 'characters 必须是数组', { status: 400 });
        const prev = Array.isArray(bible.characters) ? bible.characters : [];
        const nextChars = [];
        const usedIds = new Set();
        for (const raw of patch.characters) {
          if (!raw || typeof raw !== 'object') throw new AppError(ErrorCodes.VALIDATION_ERROR, 'characters 每项必须是对象', { status: 400 });
          const base = prev.find((c) => (raw.id && c.id === raw.id) || (!raw.id && raw.name && c.name === raw.name)) || null;
          const rec = normalizeCharacter(raw, base, nowIso);
          if (usedIds.has(rec.id)) rec.id = newId('ch', 4);
          usedIds.add(rec.id);
          nextChars.push(rec);
        }
        if (nextChars.length > 60) throw new AppError(ErrorCodes.VALIDATION_ERROR, 'characters 最多 60 人', { status: 400 });
        bible.characters = nextChars;
        changed.push('characters');
      }
      if (patch.world !== undefined) {
        if (!patch.world || typeof patch.world !== 'object' || Array.isArray(patch.world)) throw new AppError(ErrorCodes.VALIDATION_ERROR, 'world 必须是对象', { status: 400 });
        const w = patch.world;
        const entries = Array.isArray(w.entries) ? w.entries.filter((e) => e && typeof e === 'object').map((e) => ({ title: toText(e.title, 80) || '设定', content: toText(e.content, 600) })).slice(0, 100) : (bible.world?.entries || []);
        bible.world = {
          era: w.era !== undefined ? toText(w.era, 200) : (bible.world?.era || ''),
          rules: w.rules !== undefined ? toStrArray(w.rules, { maxItems: 12, maxLen: 240 }) : (bible.world?.rules || []),
          powerSystem: w.powerSystem !== undefined ? toText(w.powerSystem, 400) : (bible.world?.powerSystem || ''),
          locations: w.locations !== undefined ? toStrArray(w.locations, { maxItems: 20, maxLen: 80 }) : (bible.world?.locations || []),
          taboos: w.taboos !== undefined ? toStrArray(w.taboos, { maxItems: 12, maxLen: 160 }) : (bible.world?.taboos || []),
          entries,
        };
        changed.push('world');
      }
      if (patch.timeline !== undefined) {
        if (!Array.isArray(patch.timeline)) throw new AppError(ErrorCodes.VALIDATION_ERROR, 'timeline 必须是数组', { status: 400 });
        bible.timeline = patch.timeline.filter((t) => t && typeof t === 'object' && toText(t.event, 300)).map((t) => ({
          id: typeof t.id === 'string' && /^[A-Za-z0-9_-]{2,80}$/.test(t.id) ? t.id : newId('tl', 3),
          time: toText(t.time, 80), event: toText(t.event, 300),
          chapter: Number.isInteger(Number(t.chapter)) && Number(t.chapter) >= 0 ? Number(t.chapter) : null,
        })).slice(0, 300);
        changed.push('timeline');
      }
      if (patch.foreshadowing !== undefined) {
        if (!Array.isArray(patch.foreshadowing)) throw new AppError(ErrorCodes.VALIDATION_ERROR, 'foreshadowing 必须是数组', { status: 400 });
        const statuses = ['planned', 'planted', 'advanced', 'resolved'];
        bible.foreshadowing = patch.foreshadowing.filter((f) => f && typeof f === 'object' && toText(f.content ?? f.setup, 240)).map((f) => ({
          id: typeof f.id === 'string' && /^[A-Za-z0-9_-]{2,80}$/.test(f.id) ? f.id : newId('fs', 3),
          content: toText(f.content, 240),
          setupChapter: toText(f.setupChapter ?? f.setup, 30),
          revealChapter: toText(f.revealChapter ?? f.reveal, 30),
          status: statuses.includes(f.status) ? f.status : 'planned',
        })).slice(0, 80);
        changed.push('foreshadowing');
      }
      if (changed.length === 0) throw new AppError(ErrorCodes.VALIDATION_ERROR, '没有可更新的字段', { status: 400 });
      bible.updatedAt = nowIso;
      bible.revision = (Number(bible.revision) || 1) + 1;
      if (!Array.isArray(bible.history)) bible.history = [];
      bible.history.push(historyEntry('manual', `手动编辑：${changed.join('、')}`, changed.map((c) => ({ type: 'manual_edit', target: c, detail: '手动修改' }))));
      if (bible.history.length > 50) bible.history.splice(0, bible.history.length - 50);
      return bible;
    });
  }

  /**
   * 根据最新章节自动抽取更新故事圣经 + 滚动摘要（一次 LLM 调用；调用方可在自动连写中通过 signal 取消）。
   * @param {string} projectId
   * @param {{chapterId?: string, signal?: AbortSignal, source?: string}} [opts]
   */
  _formatExistingSummaryText(summary) {
    const out = [];
    if (summary && summary.bookSummary) out.push('全书当前摘要：' + summary.bookSummary);
    const list = Array.isArray(summary && summary.chapterSummaries) ? summary.chapterSummaries : [];
    if (list.length) {
      out.push('已有章节摘要（仅参考）：');
      for (const s of list) out.push('第 ' + (s.index + 1) + ' 章《' + (s.title || '') + '》：' + (s.summary || '') + (s.endingState ? '（章末：' + s.endingState + '）' : ''));
    }
    return out.join('\n').slice(0, 8000);
  }

  /** v0.5.3：手动全量「更新故事圣经与摘要」——后台任务（新任务类型 bible_full_update）。 */
  async startFullUpdate(projectId, { override = null } = {}) {
    const project = await this.store.getProject(projectId);
    this.llm.ensureConfigured('bible.update', override);
    if (!this.tasks) throw new AppError(ErrorCodes.INTERNAL_ERROR, '任务管理器不可用', { status: 500 });
    await this.tasks.init();
    return this.lock.run('bible:' + projectId, async () => {
      const active = this.tasks.activeForProject(projectId);
      if (active) throw new AppError(ErrorCodes.PROJECT_BUSY, '这部作品有正在运行的任务（写作/分析/自检等），请等待完成或暂停后再更新故事圣经与摘要', { status: 409, details: { taskId: active.id, type: active.type } });
      return this.tasks.startTask('bible_full_update', { projectId, title: project.title, broadcastProgress: false }, async (ctrl) => this._runFullUpdate(projectId, ctrl, { override }));
    });
  }

  async _runFullUpdate(projectId, ctrl, { override = null } = {}) {
    const project = await this.store.getProject(projectId);
    const all = await this.store.getChapters(projectId);
    const written = all.filter((c) => extractPlainText(c.content || '').trim()).sort((a, b) => (Number(a.index) || 0) - (Number(b.index) || 0));
    if (written.length === 0) throw new AppError(ErrorCodes.VALIDATION_ERROR, '还没有已写正文的章节，无法更新故事圣经与摘要', { status: 400 });
    await ctrl.progress(8, 'preparing', '整理 ' + written.length + ' 章正文与完整大纲…');
    const outline = await this.store.getOutline(projectId).catch(() => null);
    const bible = await this.store.getBible(projectId);
    const summary = await this.store.getSummary(projectId);
    const outlineText = formatOutlineComplete(outline);
    const messages = buildBibleFullUpdateMessages({
      projectTitle: project.title, outlineText,
      storyBible: formatStoryBibleText(bible, { maxChars: 12000 }),
      existingSummary: this._formatExistingSummaryText(summary),
      chapters: written.map((c) => ({ index: c.index, title: c.title, content: extractPlainText(c.content || '') })),
    });
    await ctrl.progress(25, 'generating', '正在全量生成 ' + written.length + ' 章的摘要与故事圣经更新…');
    const res = await this.llm.chat({ messages, taskId: 'bible.update', override: override || null, temperature: 0.2, maxTokens: 8192, timeoutMs: 300000, retries: 1, label: '故事圣经与摘要全量更新', signal: ctrl.signal });
    const existingNames = [];
    for (const c of (Array.isArray(bible.characters) ? bible.characters : [])) {
      if (c.name) existingNames.push(c.name);
      if (Array.isArray(c.aliases)) for (const a of c.aliases) if (a) existingNames.push(String(a));
    }
    const parsed = parseBibleFullUpdateText(res.content || '', { chapterNumbers: written.map((c) => c.index + 1), existingNames });
    if (!parsed.ok) {
      const detail = parsed.errors.length ? parsed.errors.slice(0, 5).join('；') : '格式不合规';
      throw new AppError(ErrorCodes.MODEL_BAD_RESPONSE, '故事圣经与摘要更新失败（格式不合规，未写入任何数据）：' + detail, { status: 502, details: { errors: parsed.errors.slice(0, 10), warnings: parsed.warnings.slice(0, 10) } });
    }
    await ctrl.progress(82, 'saving', '解析成功，写入摘要与故事圣经…');
    const nowIso = this.now().toISOString();
    const byNum = new Map(parsed.data.chapters.map((r) => [r.chapterNumber, r]));
    const nextSummary = await this.store.mutateSummary(projectId, (fresh) => {
      const kept = Array.isArray(fresh.chapterSummaries) ? fresh.chapterSummaries : [];
      const writtenIds = new Set(written.map((c) => c.id));
      const list = kept.filter((s) => !writtenIds.has(s.chapterId));
      for (const ch of written) {
        const row = byNum.get(ch.index + 1);
        list.push({ chapterId: ch.id, index: ch.index, title: ch.title, summary: row.summary, endingState: row.endingState });
      }
      list.sort((a, b) => a.index - b.index);
      fresh.chapterSummaries = list;
      const recent = list.slice(-6).map((s) => '第 ' + (s.index + 1) + ' 章《' + (s.title || '') + '：' + s.summary);
      fresh.bookSummary = parsed.data.bookSummary ? parsed.data.bookSummary.slice(0, 1500) : recent.join('\n').slice(0, 1500);
      return fresh;
    });
    const merged = await this.store.mutateBible(projectId, (fresh) => mergeBibleUpdate(fresh, parsed.data.update, { chapter: null, source: 'full_update', nowIso }));
    return {
      projectId, chapterCount: written.length,
      chapterNumbers: written.map((c) => c.index + 1),
      changes: merged.changes,
      warnings: parsed.warnings || [],
      summary: nextSummary,
      storyBible: merged.bible,
      model: res.model || null,
      usage: res.usage || null,
    };
  }

  async updateFromChapter(projectId, { chapterId, signal, source = 'auto_update', override = null } = {}) {
    return this.lock.run(`bible:${projectId}`, async () => {
      const project = await this.store.getProject(projectId);
      const chapters = await this.store.getChapters(projectId);
      let chapter = null;
      if (chapterId) {
        chapter = chapters.find((c) => c.id === chapterId);
        if (!chapter) throw new AppError(ErrorCodes.CHAPTER_NOT_FOUND, '章节不存在', { status: 404, details: { chapterId } });
      } else {
        const withContent = chapters.filter((c) => extractPlainText(c.content || '').trim()).sort((a, b) => b.index - a.index);
        chapter = withContent[0] || null;
      }
      if (!chapter) throw new AppError(ErrorCodes.VALIDATION_ERROR, '还没有已生成的正文，无法更新故事圣经', { status: 400, details: { field: 'chapterId' } });
      const chapterPlain = extractPlainText(chapter.content || '');
      if (!chapterPlain.trim()) throw new AppError(ErrorCodes.VALIDATION_ERROR, '该章节还没有正文，无法更新故事圣经', { status: 400, details: { field: 'chapterId' } });
      this.llm.ensureConfigured('bible.update', override);
      const bible = await this.store.getBible(projectId);
      const summary = await this.store.getSummary(projectId);
      const recap = buildRecap({ chapters, summary, currentIndex: chapter.index });
      const messages = buildBibleUpdateMessages({
        projectTitle: project.title,
        chapterNumber: chapter.index + 1,
        chapterTitle: chapter.title,
        chapterBrief: `目标：${chapter.goal || ''}；关键事件：${chapter.keyEvent || ''}；章末钩子：${chapter.endHook || ''}`,
        storyBible: formatStoryBibleText(bible, { maxChars: 4200 }),
        recap,
        chapterText: chapterPlain.slice(0, 9000),
      });
      // 思考型模型（deepseek-flash）需给 reasoning + JSON 正文留足预算（实测 3000 级别偏小）
      const res = await this.llm.chatJson({ messages, taskId: 'bible.update', override: override || null, temperature: 0.2, maxTokens: 8192, timeoutMs: 180000, retries: 1, signal });
      const update = sanitizeBibleUpdate(res.data, { chapterNumber: chapter.index + 1, chapterText: chapterPlain });
      const nowIso = this.now().toISOString();
      // 重新读取并合并（避免长 LLM 调用期间圣经被修改导致覆盖）
      const merged = await this.store.mutateBible(projectId, (fresh) => mergeBibleUpdate(fresh, update, { chapter, source, nowIso }));
      const nextSummary = await this.store.mutateSummary(projectId, (fresh) => upsertChapterSummary(fresh, { chapter, chapterSummary: update.chapterSummary, endingState: update.endingState }));
      return {
        storyBible: merged.bible,
        changes: merged.changes,
        summary: nextSummary,
        chapterId: chapter.id,
        chapterNumber: chapter.index + 1,
        chapterSummary: update.chapterSummary,
        endingState: update.endingState,
        warnings: update.warnings,
        model: res.model,
      };
    });
  }
}

function pickTextFields(obj, keys, max) {
  const out = {};
  for (const k of keys) {
    if (obj[k] !== undefined) out[k] = toText(obj[k], max);
  }
  return out;
}