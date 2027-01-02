import { extractPlainText } from './contentMarkdown.js';

export const CHAT_TOOLS = Object.freeze([
  'outline_read', 'outline_patch', 'outline_confirm',
  'bible_read', 'bible_patch',
  'chapters_list', 'chapter_read', 'characters_list',
]);

const FS_STATUSES = ['planned', 'planted', 'advanced', 'resolved'];
const CHAR_FIELDS = ['name', 'role', 'identity', 'appearance', 'traits', 'motivation', 'flaw', 'speechTics', 'speechExamples', 'speechAvoid', 'arc', 'relations', 'appearIn', 'source', 'short', 'detailed', 'currentState', 'plotFunction'];
const CHAR_KEYS_CN = { name: '姓名', role: '定位', identity: '身份', appearance: '外貌', traits: '性格', motivation: '动机', flaw: '弱点', speechTics: '口癖', speechExamples: '口吻示范', speechAvoid: '禁用腔调', arc: '弧光', relations: '关系', appearIn: '出场', source: '来源', short: '简介', detailed: '详述', currentState: '当前状态', plotFunction: '剧情职能' };

function isObj(v) { return Boolean(v) && typeof v === 'object' && !Array.isArray(v); }
function arr(v) { return Array.isArray(v) ? v : []; }
function clip(v, n) { const s = String(v === undefined || v === null ? '' : v).trim(); return s.length > n ? s.slice(0, n) + '…' : s; }
function fail(tool, error, extra) { return Object.assign({ ok: false, tool: tool, error: String(error || '工具执行失败') }, extra || {}); }
function chapterNo(c) { return (Number(c && c.index) || 0) + 1; }
function chapterLabel(c) { return '第 ' + chapterNo(c) + ' 章《' + clip(c && c.title, 40) + '》'; }
function locateChapter(volumes, id) {
  for (let vi = 0; vi < volumes.length; vi++) {
    const chs = volumes[vi].chapters || [];
    for (let ci = 0; ci < chs.length; ci++) {
      if (chs[ci].id === id) return { vi: vi, ci: ci, c: chs[ci] };
    }
  }
  return null;
}
function locateVolume(volumes, spec) {
  if (spec && spec.volumeId !== undefined && spec.volumeId !== null && spec.volumeId !== '') {
    const i = volumes.findIndex((v) => v.id === String(spec.volumeId));
    return i >= 0 ? i : -1;
  }
  const vi = Number(spec && spec.volumeIndex);
  if (Number.isInteger(vi) && vi >= 0 && vi < volumes.length) return vi;
  return -1;
}

/**
 * 对话 AI 的作品编辑工具箱（仅作用于传入的当前 projectId；所有写入都经现有 Service 校验）。
 * run(projectId, tool, args, { message }) -> { ok, tool, summary?, changes?, error?, ... }
 */
export function createChatToolRunner({ store, outlineService, bibleService, chapterService, lock }) {
  const withLock = (key, fn) => (lock && typeof lock.run === 'function' ? lock.run(key, fn) : fn());

  async function outlineRead(projectId, args, tool) {
    const project = await store.getProject(projectId);
    const outline = await store.getOutline(projectId);
    if (!outline) return fail(tool, '这部作品还没有大纲，请先生成大纲后再读取或修改');
    const liveChapters = await store.getChapters(projectId);
    const live = new Map(liveChapters.map((c) => [c.id, c]));
    const viWanted = args.volumeIndex === undefined ? null : Number(args.volumeIndex);
    if (viWanted !== null && (!Number.isInteger(viWanted) || viWanted < 0 || viWanted >= arr(outline.volumes).length)) return fail(tool, 'volumeIndex 超出范围（从 0 开始）');
    const volumes = arr(outline.volumes).map((v, vi) => {
      const chapters = arr(v.chapters).map((c) => {
        const lc = live.get(c.id) || {};
        return { id: c.id, index: c.index, title: c.title, goal: clip(c.goal, 100), keyEvent: clip(c.keyEvent, 140), endHook: clip(c.endHook, 100), targetWords: c.targetWords, status: lc.status || c.status || 'pending', wordCount: Number(lc.wordCount) || 0, hasContent: Boolean(lc.content && lc.content.trim()) };
      });
      return { volumeIndex: vi, volumeId: v.id || '', title: v.title || '', chapters: viWanted === null || viWanted === vi ? chapters : [] };
    });
    return {
      ok: true, tool: tool,
      outline: {
        confirmed: Boolean(outline.confirmedAt), confirmedAt: outline.confirmedAt || null,
        pacing: project.pacing, requiresConfirm: project.pacing === 'collab' && !outline.confirmedAt,
        chapterCount: liveChapters.length,
        storyCore: outline.storyCore || {}, mainPlot: outline.mainPlot || {},
        foreshadowing: arr(outline.foreshadowing).map((f, i) => ({ index: i, content: f.content || '', setup: f.setup ?? f.setupChapter ?? '', reveal: f.reveal ?? f.revealChapter ?? '', status: f.status || 'planned' })),
        volumes: viWanted === null ? volumes : volumes.filter((v) => v.volumeIndex === viWanted),
      },
    };
  }

  async function outlinePatch(projectId, args, tool) {
    const project = await store.getProject(projectId);
    const base = await store.getOutline(projectId);
    if (!base) return fail(tool, '这部作品还没有大纲，请先生成大纲后再修改');
    const volumes = arr(base.volumes).map((v) => ({
      id: v.id, title: v.title || '',
      chapters: arr(v.chapters).map((c) => ({ id: c.id, index: c.index, title: c.title, goal: c.goal || '', keyEvent: c.keyEvent || '', endHook: c.endHook || '', targetWords: c.targetWords })),
    }));
    if (!volumes.length) return fail(tool, '现有大纲没有可用卷/章数据，无法局部修改');
    const changes = [];
    const body = {};
    let touched = false;
    let volumesTouched = false;

    for (const key of ['storyCore', 'mainPlot']) {
      if (args[key] === undefined) continue;
      if (!isObj(args[key])) return fail(tool, key + ' 必须是对象');
      const allowed = key === 'storyCore' ? ['logline', 'theme', 'hook'] : ['inciting', 'turn1', 'midpoint', 'turn2', 'climax', 'ending'];
      const cur = isObj(base[key]) ? base[key] : {};
      const merged = Object.assign({}, cur);
      const keysChanged = [];
      for (const k of allowed) {
        if (args[key][k] === undefined) continue;
        if (typeof args[key][k] !== 'string') return fail(tool, key + '.' + k + ' 必须是字符串');
        merged[k] = args[key][k];
        if (String(args[key][k]).trim() !== String(cur[k] || '').trim()) keysChanged.push(k);
      }
      if (Object.keys(args[key]).some((k) => !allowed.includes(k))) return fail(tool, key + ' 含有不支持的字段（可用：' + allowed.join('/') + '）');
      if (keysChanged.length) { body[key] = merged; touched = true; changes.push('大纲：' + (key === 'storyCore' ? '故事核心' : '主线') + ' 更新（' + keysChanged.join('、') + '）'); }
    }

    if (args.volumeUpdates !== undefined) {
      if (!Array.isArray(args.volumeUpdates)) return fail(tool, 'volumeUpdates 必须是数组');
      for (const u of args.volumeUpdates) {
        if (!isObj(u)) return fail(tool, 'volumeUpdates 每项必须是对象');
        const vi = locateVolume(volumes, u);
        if (vi < 0) return fail(tool, '找不到卷（volumeId/volumeIndex）：' + JSON.stringify({ volumeId: u.volumeId, volumeIndex: u.volumeIndex }) + '，请先 outline_read');
        const title = typeof u.title === 'string' ? u.title.trim() : '';
        if (!title) return fail(tool, 'volumeUpdates 的 title 不能为空');
        if (title !== volumes[vi].title) { changes.push('大纲：卷名「' + clip(volumes[vi].title, 20) + '」→「' + clip(title, 24) + '」'); volumes[vi].title = title; volumesTouched = true; touched = true; }
      }
    }

    if (args.chapterUpdates !== undefined) {
      if (!Array.isArray(args.chapterUpdates)) return fail(tool, 'chapterUpdates 必须是数组');
      for (const u of args.chapterUpdates) {
        if (!isObj(u) || typeof u.id !== 'string' || !u.id) return fail(tool, 'chapterUpdates 每项必须是含 id 的对象');
        const loc = locateChapter(volumes, u.id);
        if (!loc) return fail(tool, '找不到章节 id：' + u.id + '（请先 outline_read 获取真实 id，不要编造）');
        const oldTitle = loc.c.title;
        const fields = [];
        for (const k of ['title', 'goal', 'keyEvent', 'endHook', 'targetWords']) {
          if (u[k] === undefined) continue;
          if (k === 'targetWords') {
            const n = Number(u[k]);
            if (!Number.isInteger(n) || n < 100 || n > 10000) return fail(tool, '章节 ' + u.id + ' 的 targetWords 必须是 100~10000 的整数');
            if (loc.c[k] !== n) { loc.c[k] = n; fields.push('预计字数'); }
          } else {
            const v = String(u[k] === null ? '' : u[k]).trim();
            if (k === 'title' && !v) return fail(tool, '章节 ' + u.id + ' 的标题不能为空');
            if (String(loc.c[k] || '') !== v) { loc.c[k] = v; fields.push({ title: '标题', goal: '目标', keyEvent: '关键事件', endHook: '钩子' }[k]); }
          }
        }
        if (!fields.length) return fail(tool, '章节 ' + u.id + ' 没有给出有变化的可修改字段（title/goal/keyEvent/endHook/targetWords）');
        volumesTouched = true; touched = true;
        if (fields.length === 1 && fields[0] === '标题') changes.push('大纲：' + chapterLabel(loc.c) + '（原《' + clip(oldTitle, 30) + '》）');
        else changes.push('大纲：' + chapterLabel(loc.c) + ' 已更新（' + fields.join('、') + '）');
      }
    }

    if (args.insertChapters !== undefined) {
      if (!Array.isArray(args.insertChapters)) return fail(tool, 'insertChapters 必须是数组');
      for (const it of args.insertChapters) {
        if (!isObj(it)) return fail(tool, 'insertChapters 每项必须是对象');
        const title = typeof it.title === 'string' ? it.title.trim() : '';
        if (!title) return fail(tool, 'insertChapters 每项必须有 title');
        if (title.length > 120) return fail(tool, '新章节标题不能超过 120 字');
        const rec = { title: title };
        for (const k of ['goal', 'keyEvent', 'endHook']) if (it[k] !== undefined) rec[k] = String(it[k] === null ? '' : it[k]);
        if (it.targetWords !== undefined) {
          const n = Number(it.targetWords);
          if (!Number.isInteger(n) || n < 100 || n > 10000) return fail(tool, '新章节 targetWords 必须是 100~10000 的整数');
          rec.targetWords = n;
        }
        if (typeof it.afterChapterId === 'string' && it.afterChapterId) {
          const loc = locateChapter(volumes, it.afterChapterId);
          if (!loc) return fail(tool, 'insertChapters 的 afterChapterId 不存在：' + it.afterChapterId + '（请先 outline_read）');
          volumes[loc.vi].chapters.splice(loc.ci + 1, 0, rec);
          changes.push('大纲：在' + chapterLabel(loc.c) + '后新增章节「' + clip(title, 40) + '」');
        } else if (it.volumeIndex !== undefined) {
          const vi = Number(it.volumeIndex);
          if (!Number.isInteger(vi) || vi < 0 || vi >= volumes.length) return fail(tool, 'insertChapters 的 volumeIndex 超出范围（从 0 开始）');
          volumes[vi].chapters.push(rec);
          changes.push('大纲：在卷「' + clip(volumes[vi].title, 24) + '」末尾新增章节「' + clip(title, 40) + '」');
        } else {
          return fail(tool, 'insertChapters 每项需要 afterChapterId（某章之后）或 volumeIndex（某卷末尾）');
        }
        volumesTouched = true; touched = true;
      }
    }

    if (args.deleteChapters !== undefined) {
      if (!Array.isArray(args.deleteChapters) || !args.deleteChapters.length) return fail(tool, 'deleteChapters 必须是非空数组（章节 id 列表）');
      for (const id of args.deleteChapters) {
        if (typeof id !== 'string' || !id) return fail(tool, 'deleteChapters 每项必须是章节 id 字符串');
        const loc = locateChapter(volumes, id);
        if (!loc) return fail(tool, 'deleteChapters 找不到章节 id：' + id + '（请先 outline_read）');
        const label = chapterLabel(loc.c);
        volumes[loc.vi].chapters.splice(loc.ci, 1);
        changes.push('大纲：删除' + label);
        volumesTouched = true; touched = true;
      }
      for (let vi = volumes.length - 1; vi >= 0; vi--) {
        if (!volumes[vi].chapters.length) { changes.push('大纲：移除已无章节的卷「' + clip(volumes[vi].title, 24) + '」'); volumes.splice(vi, 1); }
      }
      if (!volumes.length || volumes.every((v) => !v.chapters.length)) return fail(tool, '不能删除大纲里的全部章节；至少要保留 1 章');
    }

    let fs = arr(base.foreshadowing).map((f) => ({ content: f.content || '', setup: String(f.setup ?? f.setupChapter ?? ''), reveal: String(f.reveal ?? f.revealChapter ?? ''), status: FS_STATUSES.includes(f.status) ? f.status : 'planned' }));
    let fsTouched = false;
    if (args.foreshadowingUpdates !== undefined) {
      if (!Array.isArray(args.foreshadowingUpdates)) return fail(tool, 'foreshadowingUpdates 必须是数组');
      for (const u of args.foreshadowingUpdates) {
        if (!isObj(u)) return fail(tool, 'foreshadowingUpdates 每项必须是对象');
        const i = Number(u.index);
        if (!Number.isInteger(i) || i < 0 || i >= fs.length) return fail(tool, 'foreshadowingUpdates 的 index 超出范围（0~' + Math.max(0, fs.length - 1) + '，请先 outline_read）');
        let changed = false;
        for (const k of ['content', 'setup', 'reveal', 'status']) {
          if (u[k] === undefined) continue;
          if (k === 'status' && !FS_STATUSES.includes(u[k])) return fail(tool, '伏笔 status 只能是 planned/planted/advanced/resolved');
          if (k === 'content' && !String(u[k] || '').trim()) return fail(tool, '伏笔 content 不能为空');
          fs[i][k] = String(u[k]);
          changed = true;
        }
        if (!changed) return fail(tool, 'foreshadowingUpdates 第 ' + i + ' 项没有可修改字段');
        changes.push('大纲：更新伏笔 #' + (i + 1) + '「' + clip(fs[i].content, 18) + '」'); fsTouched = true; touched = true;
      }
    }
    if (args.foreshadowingAdd !== undefined) {
      if (!Array.isArray(args.foreshadowingAdd)) return fail(tool, 'foreshadowingAdd 必须是数组');
      for (const f of args.foreshadowingAdd) {
        if (!isObj(f) || !String(f.content || '').trim()) return fail(tool, 'foreshadowingAdd 每项必须有 content');
        const status = f.status === undefined ? 'planned' : f.status;
        if (!FS_STATUSES.includes(status)) return fail(tool, '伏笔 status 只能是 planned/planted/advanced/resolved');
        fs.push({ content: String(f.content).trim(), setup: String(f.setup ?? f.setupChapter ?? ''), reveal: String(f.reveal ?? f.revealChapter ?? ''), status: status });
        changes.push('大纲：新增伏笔「' + clip(f.content, 18) + '」'); fsTouched = true; touched = true;
      }
    }
    if (args.foreshadowingRemove !== undefined) {
      if (!Array.isArray(args.foreshadowingRemove) || !args.foreshadowingRemove.length) return fail(tool, 'foreshadowingRemove 必须是非空 index 数组');
      const idxs = args.foreshadowingRemove.map((x) => Number(x)).sort((a, b) => b - a);
      for (const i of idxs) {
        if (!Number.isInteger(i) || i < 0 || i >= fs.length) return fail(tool, 'foreshadowingRemove 的 index 超出范围（请先 outline_read）');
        if (i >= fs.length) continue;
        changes.push('大纲：删除伏笔 #' + (i + 1) + '「' + clip(fs[i].content, 18) + '」'); fs.splice(i, 1);
      }
      fsTouched = true; touched = true;
    }
    if (fsTouched) body.foreshadowing = fs;
    if (volumesTouched) body.volumes = volumes;
    if (!touched || Object.keys(body).length === 0) return fail(tool, '没有可应用的修改。请在 outline_patch 中提供 storyCore/mainPlot/chapterUpdates/insertChapters/deleteChapters/volumeUpdates/foreshadowing* 中至少一项');

    const view = await withLock('outline:' + projectId, () => outlineService.updateOutline(projectId, body));
    const confirmed = Boolean(view && view.confirmedAt);
    const requiresConfirm = project.pacing === 'collab' && !confirmed;
    return {
      ok: true, tool: tool, changes: changes,
      summary: '已修改大纲：' + changes.map((s) => s.replace(/^大纲：/, '')).join('；'),
      outline: { confirmed: confirmed, requiresConfirm: requiresConfirm, volumeCount: arr(view && view.volumes).length, chapterCount: arr(view && view.volumes).reduce((n, v) => n + arr(v.chapters).length, 0) },
    };
  }

  async function outlineConfirm(projectId, args, tool, ctx) {
    const message = String((ctx && ctx.message) || '');
    if (!/(确认|定稿|通过|就这样)/.test(message)) return fail(tool, '仅当用户明确要求确认大纲（例如「确认大纲」）时才能调用 outline_confirm；不要把修改大纲当作确认');
    const view = await withLock('outline:' + projectId, () => outlineService.confirm(projectId));
    return { ok: true, tool: tool, changes: ['大纲：已确认'], summary: '大纲已确认', outline: { confirmed: Boolean(view && view.confirmedAt), requiresConfirm: false, chapterCount: arr(view && view.volumes).reduce((n, v) => n + arr(v.chapters).length, 0) } };
  }

  async function bibleRead(projectId, args, tool) {
    const bible = await store.getBible(projectId);
    return {
      ok: true, tool: tool,
      bible: {
        revision: bible.revision || 1,
        storyCore: bible.storyCore || {}, mainPlot: bible.mainPlot || {},
        characters: arr(bible.characters).map((c) => ({ id: c.id, name: c.name, role: c.role || '', identity: c.identity || '', traits: arr(c.traits), appearance: arr(c.appearance), speechTics: c.speechTics || '', speechExamples: arr(c.speechExamples), speechAvoid: c.speechAvoid || '', motivation: c.motivation || '', flaw: c.flaw || '', arc: c.arc || '', relations: arr(c.relations), appearIn: arr(c.appearIn), short: clip(c.short, 200), detailed: clip(c.detailed, 500), currentState: clip(c.currentState, 300), plotFunction: clip(c.plotFunction, 200), hasImage: Boolean(c.image) })),
        world: bible.world || {}, timeline: arr(bible.timeline).map((t, i) => ({ index: i, id: t.id, time: t.time || '', event: clip(t.event, 200), chapter: t.chapter ?? null })),
        foreshadowing: arr(bible.foreshadowing).map((f, i) => ({ index: i, id: f.id, content: f.content || '', setupChapter: f.setupChapter ?? f.setup ?? '', revealChapter: f.revealChapter ?? f.reveal ?? '', status: f.status || 'planned' })),
      },
    };
  }

  async function biblePatch(projectId, args, tool) {
    if (!bibleService || typeof bibleService.updateManual !== 'function') return fail(tool, '故事圣经服务不可用');
    const bible = await store.getBible(projectId);
    const patch = {};
    const changes = [];
    let touched = false;

    for (const key of ['storyCore', 'mainPlot']) {
      if (args[key] === undefined) continue;
      if (!isObj(args[key])) return fail(tool, key + ' 必须是对象');
      const allowed = key === 'storyCore' ? ['logline', 'theme', 'hook'] : ['inciting', 'turn1', 'midpoint', 'turn2', 'climax', 'ending'];
      const clean = {};
      for (const k of Object.keys(args[key])) {
        if (!allowed.includes(k)) return fail(tool, key + ' 不支持字段：' + k + '（可用：' + allowed.join('/') + '）');
        if (typeof args[key][k] !== 'string') return fail(tool, key + '.' + k + ' 必须是字符串');
        clean[k] = args[key][k];
      }
      if (Object.keys(clean).length) { patch[key] = clean; touched = true; changes.push('故事圣经：' + (key === 'storyCore' ? '故事核心' : '主线') + ' 更新（' + Object.keys(clean).join('、') + '）'); }
    }

    let chars = arr(bible.characters).map((c) => Object.assign({}, c));
    let charsTouched = false;
    if (args.characterUpdates !== undefined) {
      if (!Array.isArray(args.characterUpdates)) return fail(tool, 'characterUpdates 必须是数组');
      for (const u of args.characterUpdates) {
        if (!isObj(u)) return fail(tool, 'characterUpdates 每项必须是对象');
        let idx = -1;
        if (typeof u.id === 'string' && u.id) idx = chars.findIndex((c) => c.id === u.id);
        else if (typeof u.name === 'string' && u.name) idx = chars.findIndex((c) => c.name === u.name);
        if (idx < 0) return fail(tool, '找不到人物：' + JSON.stringify(u.id || u.name) + '（请先 bible_read 或 characters_list 获取真实 id/姓名）');
        const before = chars[idx];
        const allowed = CHAR_FIELDS.filter((k) => k !== 'name');
        const fields = [];
        const known = Object.keys(u).filter((k) => k !== 'id' && CHAR_FIELDS.includes(k));
        if (!known.length) return fail(tool, 'characterUpdates 给「' + before.name + '」没有可修改字段');
        const merged = Object.assign({}, before);
        for (const k of known) {
          if (Array.isArray(u[k]) && ['appearance', 'traits', 'speechExamples', 'relations', 'appearIn'].includes(k)) fields.push(CHAR_KEYS_CN[k]);
          else if (!Array.isArray(u[k]) || ['appearance', 'traits', 'speechExamples', 'relations', 'appearIn'].includes(k)) fields.push(CHAR_KEYS_CN[k] || k);
          merged[k] = u[k];
        }
        merged.id = before.id;
        merged.source = before.source || 'manual';
        chars[idx] = merged; charsTouched = true; touched = true;
        changes.push('故事圣经：人物「' + clip(merged.name, 16) + '」更新（' + Array.from(new Set(fields)).join('、') + '）');
      }
    }
    if (args.characterAdd !== undefined) {
      if (!Array.isArray(args.characterAdd)) return fail(tool, 'characterAdd 必须是数组');
      for (const raw of args.characterAdd) {
        if (!isObj(raw) || !String(raw.name || '').trim()) return fail(tool, 'characterAdd 每项必须有 name');
        const rec = {};
        for (const k of CHAR_FIELDS) if (raw[k] !== undefined) rec[k] = raw[k];
        rec.source = 'manual';
        chars.push(rec); charsTouched = true; touched = true;
        changes.push('故事圣经：新增人物「' + clip(rec.name, 16) + '」');
      }
    }
    if (args.characterRemove !== undefined) {
      if (!Array.isArray(args.characterRemove) || !args.characterRemove.length) return fail(tool, 'characterRemove 必须是非空数组（人物 id 或姓名）');
      for (const it of args.characterRemove) {
        const id = isObj(it) ? it.id : (typeof it === 'string' ? it : '');
        const name = isObj(it) ? it.name : (typeof it === 'string' ? it : '');
        const idx = chars.findIndex((c) => (id && c.id === id) || (name && c.name === name));
        if (idx < 0) return fail(tool, 'characterRemove 找不到人物：' + (id || name) + '（请先 characters_list）');
        changes.push('故事圣经：删除人物「' + clip(chars[idx].name, 16) + '」'); chars.splice(idx, 1); charsTouched = true; touched = true;
      }
    }
    if (charsTouched) {
      if (!chars.length) return fail(tool, '不能删除故事圣经里的全部人物');
      patch.characters = chars;
    }

    if (args.worldPatch !== undefined) {
      if (!isObj(args.worldPatch)) return fail(tool, 'worldPatch 必须是对象');
      const w = Object.assign({}, isObj(bible.world) ? bible.world : {});
      const allowedW = ['era', 'rules', 'powerSystem', 'locations', 'taboos', 'entries'];
      const keys = Object.keys(args.worldPatch);
      if (keys.some((k) => !allowedW.includes(k))) return fail(tool, 'worldPatch 含不支持字段（可用：' + allowedW.join('/') + '）');
      const changed = [];
      for (const k of keys) { w[k] = args.worldPatch[k]; changed.push({ era: '时代', rules: '规则', powerSystem: '力量体系', locations: '地点', taboos: '禁忌', entries: '设定条目' }[k] || k); }
      if (changed.length) { patch.world = w; touched = true; changes.push('故事圣经：世界观更新（' + changed.join('、') + '）'); }
    }

    let timeline = arr(bible.timeline).map((t) => Object.assign({}, t));
    let tlTouched = false;
    if (args.timelineAdd !== undefined) {
      if (!Array.isArray(args.timelineAdd)) return fail(tool, 'timelineAdd 必须是数组');
      for (const t of args.timelineAdd) {
        if (!isObj(t) || !String(t.event || '').trim()) return fail(tool, 'timelineAdd 每项必须有 event');
        const rec = { time: String(t.time ?? ''), event: String(t.event).trim() };
        if (t.chapter !== undefined && t.chapter !== null && Number.isInteger(Number(t.chapter))) rec.chapter = Number(t.chapter);
        timeline.push(rec); tlTouched = true; touched = true;
        changes.push('故事圣经：新增时间线「' + clip(rec.event, 20) + '」');
      }
    }
    if (args.timelineRemove !== undefined) {
      if (!Array.isArray(args.timelineRemove) || !args.timelineRemove.length) return fail(tool, 'timelineRemove 必须是非空数组（时间线 id）');
      for (const id of args.timelineRemove) {
        if (typeof id !== 'string' || !id) return fail(tool, 'timelineRemove 每项必须是时间线 id 字符串');
        const idx = timeline.findIndex((t) => t.id === id);
        if (idx < 0) return fail(tool, 'timelineRemove 找不到 id：' + id + '（请先 bible_read）');
        changes.push('故事圣经：删除时间线「' + clip(timeline[idx].event, 20) + '」'); timeline.splice(idx, 1); tlTouched = true; touched = true;
      }
    }
    if (tlTouched) patch.timeline = timeline;

    let fs = arr(bible.foreshadowing).map((f) => Object.assign({}, f));
    let fsTouched = false;
    if (args.foreshadowingUpdates !== undefined) {
      if (!Array.isArray(args.foreshadowingUpdates)) return fail(tool, 'foreshadowingUpdates 必须是数组');
      for (const u of args.foreshadowingUpdates) {
        if (!isObj(u)) return fail(tool, 'foreshadowingUpdates 每项必须是对象');
        const i = Number(u.index);
        if (!Number.isInteger(i) || i < 0 || i >= fs.length) return fail(tool, 'foreshadowingUpdates 的 index 超出范围（请先 bible_read）');
        let changed = false;
        if (u.content !== undefined) { if (!String(u.content || '').trim()) return fail(tool, '伏笔 content 不能为空'); fs[i].content = String(u.content); changed = true; }
        if (u.setupChapter !== undefined || u.setup !== undefined) { fs[i].setupChapter = String(u.setupChapter ?? u.setup ?? ''); changed = true; }
        if (u.revealChapter !== undefined || u.reveal !== undefined) { fs[i].revealChapter = String(u.revealChapter ?? u.reveal ?? ''); changed = true; }
        if (u.status !== undefined) { if (!FS_STATUSES.includes(u.status)) return fail(tool, '伏笔 status 只能是 planned/planted/advanced/resolved'); fs[i].status = u.status; changed = true; }
        if (!changed) return fail(tool, 'foreshadowingUpdates 第 ' + i + ' 项没有可修改字段');
        changes.push('故事圣经：更新伏笔 #' + (i + 1) + '「' + clip(fs[i].content, 18) + '」'); fsTouched = true; touched = true;
      }
    }
    if (args.foreshadowingAdd !== undefined) {
      if (!Array.isArray(args.foreshadowingAdd)) return fail(tool, 'foreshadowingAdd 必须是数组');
      for (const f of args.foreshadowingAdd) {
        if (!isObj(f) || !String(f.content || '').trim()) return fail(tool, 'foreshadowingAdd 每项必须有 content');
        const status = f.status === undefined ? 'planned' : f.status;
        if (!FS_STATUSES.includes(status)) return fail(tool, '伏笔 status 只能是 planned/planted/advanced/resolved');
        fs.push({ content: String(f.content).trim(), setupChapter: String(f.setupChapter ?? f.setup ?? ''), revealChapter: String(f.revealChapter ?? f.reveal ?? ''), status: status });
        changes.push('故事圣经：新增伏笔「' + clip(f.content, 18) + '」'); fsTouched = true; touched = true;
      }
    }
    if (args.foreshadowingRemove !== undefined) {
      if (!Array.isArray(args.foreshadowingRemove) || !args.foreshadowingRemove.length) return fail(tool, 'foreshadowingRemove 必须是非空数组（index）');
      const idxs = args.foreshadowingRemove.map((x) => Number(x)).sort((a, b) => b - a);
      for (const i of idxs) {
        if (!Number.isInteger(i) || i < 0 || i >= fs.length) return fail(tool, 'foreshadowingRemove 的 index 超出范围（请先 bible_read）');
        changes.push('故事圣经：删除伏笔 #' + (i + 1) + '「' + clip(fs[i].content, 18) + '」'); fs.splice(i, 1);
      }
      fsTouched = true; touched = true;
    }
    if (fsTouched) patch.foreshadowing = fs;

    if (!touched || Object.keys(patch).length === 0) return fail(tool, '没有可应用的修改。请在 bible_patch 中提供 storyCore/mainPlot/characterUpdates/characterAdd/characterRemove/worldPatch/timeline*/foreshadowing* 中至少一项');
    const next = await withLock('bible:' + projectId, () => bibleService.updateManual(projectId, patch));
    return { ok: true, tool: tool, changes: changes, summary: '已修改故事圣经：' + changes.map((s) => s.replace(/^故事圣经：/, '')).join('；'), bible: { revision: next.revision || 1, characterCount: arr(next.characters).length } };
  }

  async function chaptersList(projectId, args, tool) {
    const chapters = await store.getChapters(projectId);
    const items = [...chapters].sort((a, b) => (Number(a.index) || 0) - (Number(b.index) || 0)).map((c) => ({ id: c.id, index: c.index, volumeTitle: c.volumeTitle || '', title: c.title || '', status: c.status || 'pending', wordCount: Number(c.wordCount) || 0, hasContent: Boolean(c.content && c.content.trim()), targetWords: c.targetWords }));
    return { ok: true, tool: tool, total: items.length, items: items };
  }

  async function chapterRead(projectId, args, tool) {
    const chapters = await store.getChapters(projectId);
    let c = null;
    if (typeof args.chapterId === 'string' && args.chapterId) c = chapters.find((x) => x.id === args.chapterId) || null;
    else if (args.index !== undefined) { const i = Number(args.index); if (Number.isInteger(i)) c = chapters.find((x) => Number(x.index) === i) || null; }
    if (!c) return fail(tool, '找不到章节（请提供 chapters_list 里的 chapterId，或 index 从 0 开始）；不要编造 id');
    let maxChars = args.maxChars === undefined ? 2000 : Number(args.maxChars);
    if (!Number.isFinite(maxChars)) maxChars = 2000;
    maxChars = Math.max(200, Math.min(4000, Math.round(maxChars)));
    const plain = extractPlainText(c.content || '');
    return { ok: true, tool: tool, chapter: { id: c.id, index: c.index, title: c.title, volumeTitle: c.volumeTitle || '', status: c.status, wordCount: Number(c.wordCount) || 0, hasContent: Boolean(plain.trim()) }, totalChars: plain.length, truncated: plain.length > maxChars, text: plain.slice(0, maxChars) };
  }

  async function charactersList(projectId, args, tool) {
    const bible = await store.getBible(projectId);
    return { ok: true, tool: tool, total: arr(bible.characters).length, items: arr(bible.characters).map((c) => ({ id: c.id, name: c.name, role: c.role || '', identity: clip(c.identity, 60), short: clip(c.short, 120), currentState: clip(c.currentState, 160), traits: arr(c.traits).slice(0, 6), speechTics: clip(c.speechTics, 60), hasImage: Boolean(c.image) })) };
  }

  async function run(projectId, tool, rawArgs, ctx = {}) {
    if (!CHAT_TOOLS.includes(tool)) return fail(tool, '未知工具：' + String(tool) + '。可用工具：' + CHAT_TOOLS.join('、'));
    const args = rawArgs === undefined || rawArgs === null ? {} : rawArgs;
    if (!isObj(args)) return fail(tool, 'args 必须是 JSON 对象（没有参数时传 {}）');
    if (args.projectId !== undefined || args.project_id !== undefined) return fail(tool, '工具不接受 projectId：只能操作当前作品');
    try {
      if (tool === 'outline_patch' || tool === 'outline_confirm' || tool === 'bible_patch') {
        const aw = await store.getAutoWrite(projectId).catch(() => null);
        if (aw && aw.active) return fail(tool, '全自动连写进行中，暂时不能修改大纲/故事圣经；请先暂停或取消连写后再试');
      }
      switch (tool) {
        case 'outline_read': return await outlineRead(projectId, args, tool);
        case 'outline_patch': return await outlinePatch(projectId, args, tool);
        case 'outline_confirm': return await outlineConfirm(projectId, args, tool, ctx);
        case 'bible_read': return await bibleRead(projectId, args, tool);
        case 'bible_patch': return await biblePatch(projectId, args, tool);
        case 'chapters_list': return await chaptersList(projectId, args, tool);
        case 'chapter_read': return await chapterRead(projectId, args, tool);
        case 'characters_list': return await charactersList(projectId, args, tool);
        default: return fail(tool, '未知工具：' + String(tool));
      }
    } catch (err) {
      const msg = err && err.message ? err.message : String(err);
      return fail(tool, msg, err && err.code ? { code: err.code } : {});
    }
  }

  return { run: run, tools: CHAT_TOOLS };
}
