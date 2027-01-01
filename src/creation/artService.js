import fsp from 'node:fs/promises';
import { AppError, ErrorCodes } from '../core/errors.js';
import { randomToken } from '../core/ids.js';
import { buildSceneDescriptionMessages } from './prompts.js';
import { extractPlainText, formatImageMarker, sanitizeImageCaption } from './contentMarkdown.js';
import { readImageDimensions } from './projectImages.js';

/** 画风预设（服务端为唯一事实来源；前端通过 GET /api/v1/art/style-presets 读取）。 */
export const ART_STYLE_PRESETS = Object.freeze([
  // 二次元分类
  { id: 'anime-guofeng', name: '国风二次元', group: 'anime', prompt: '国风二次元插画，工笔线条与赛璐璐上色结合，古典服饰纹样，雅致配色，精致发饰与衣袂细节，东方美学氛围' },
  { id: 'anime-jp', name: '日系二次元', group: 'anime', prompt: '日系二次元动画风格，清爽干净线条，通透大眼睛，细腻发丝，赛璐璐平涂与柔和渐变，明亮通透色调' },
  { id: 'anime-cel', name: '赛璐璐', group: 'anime', prompt: '赛璐璐上色，清晰硬边阴影，明快色块，干净利落线稿，经典动漫赛璐璐风格' },
  { id: 'anime-painterly', name: '厚涂二次元', group: 'anime', prompt: '厚涂二次元插画，半写实厚涂笔触，丰富的光影体积感，细腻肌肤与材质肌理，氛围感强' },
  { id: 'anime-kr', name: '韩系半厚涂', group: 'anime', prompt: '韩系半厚涂插画，精致五官，柔美光影，低饱和高级配色，细腻发丝与衣料质感，时尚人物气质' },
  { id: 'anime-stand', name: '二次元立绘', group: 'anime', prompt: '二次元角色立绘，七分身至全身构图，干净纯色或简洁渐层背景，角色设计清晰，服饰与配件细节完整，站姿自然' },
  // 常见风格
  { id: 'ink', name: '水墨', group: 'common', prompt: '中国水墨画风格，墨色浓淡晕染，留白意境，宣纸纹理，写意笔触' },
  { id: 'guofeng', name: '国风工笔', group: 'common', prompt: '国风工笔与古风插画，精致线描，典雅配色，传统建筑与服饰细节，工整细腻' },
  { id: 'photo', name: '写实摄影', group: 'common', prompt: '写实摄影风格，真实肤质与材质，自然光影，电影镜头感，85mm 人像焦段，浅景深' },
  { id: 'watercolor', name: '水彩', group: 'common', prompt: '水彩手绘风格，透明水色晕染，纸纹与留白，柔和笔触，清新通透' },
  { id: 'oil', name: '油画', group: 'common', prompt: '古典油画风格，厚实笔触，浓郁色彩，明暗对照，画布肌理' },
  { id: 'pixel', name: '像素', group: 'common', prompt: '像素艺术，复古 16-bit 游戏像素风，清晰像素块，有限调色板，复古氛围' },
  { id: 'cyber', name: '赛博朋克', group: 'common', prompt: '赛博朋克风格，霓虹灯光，冷暖强对比，未来都市，雨夜反光，科技感细节' },
  { id: 'dark-fantasy', name: '暗黑幻想', group: 'common', prompt: '暗黑幻想插画，哥特氛围，低照度戏剧光，深沉配色，史诗感，细腻材质' },
  { id: 'picturebook', name: '绘本', group: 'common', prompt: '儿童绘本插画风格，温柔手绘质感，明快柔和配色，童话氛围，圆润造型' },
]);

const GROUP_LABELS = Object.freeze({ anime: '二次元', common: '常见风格' });
const ASPECTS = Object.freeze({
  portrait: { size: '1024x1536', label: '竖图', phrase: '竖版构图，人物立绘比例' },
  square: { size: '1024x1024', label: '方图', phrase: '方形构图，主体居中，画面平衡' },
  landscape: { size: '1536x1024', label: '横图', phrase: '横版宽幅构图，场景与氛围展开' },
});
const FALLBACK_SIZES = ['1024x1536', '1024x1024', '768x1024', '512x512'];
const MAX_SCENE = 1200;
const MAX_STYLE_PROMPT = 500;
const MAX_CAPTION = 300;
const MAX_HINT = 900;
// v0.5.0：参考章节多选（上限 5 章；每章摘录 ≤1500 字、合计 ≤4500 字）
const MAX_REF_CHAPTERS = 5;
const MAX_REF_CHAPTER_CHARS = 1500;
const MAX_REF_TOTAL_CHARS = 4500;
const SENSITIVE_KEYS = new Set(['stylePreset', 'stylePrompt', 'caption', 'characterId', 'sceneDescription', 'freeform', 'aspect', 'size', 'seed', 'asPortrait', 'override']);

function vErr(field, message) {
  return new AppError(ErrorCodes.VALIDATION_ERROR, message, { status: 400, details: { field } });
}
function cleanText(value, max) {
  return String(value ?? '').replace(/\r\n?/g, '\n').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, max);
}
function oneLine(value, max = 200) {
  const s = String(value ?? '').replace(/\s+/g, ' ').trim();
  return s.length > max ? `${s.slice(0, max)}…` : s;
}
function findPreset(idOrName) {
  if (typeof idOrName !== 'string' || !idOrName.trim()) return null;
  const key = idOrName.trim();
  return ART_STYLE_PRESETS.find((p) => p.id === key) || ART_STYLE_PRESETS.find((p) => p.name === key) || null;
}
function styleLabel(preset, stylePrompt) {
  const bits = [];
  if (preset) bits.push(preset.name);
  if (stylePrompt) bits.push(`自定义：${oneLine(stylePrompt, 120)}`);
  return bits.length ? bits.join(' + ') : null;
}
/**
 * 区分「预设画风文本」与「用户自己的画风提示词」：前端点选预设会把预设提示词填入输入框，用户可在其后追加/改写。
 * 若 stylePrompt 已包含预设提示词，只把剩余部分视为用户自定义（避免最终提示词里重复出现预设文本，并让用户词单独排在前面）。
 */
function splitCustomStyle(preset, stylePrompt) {
  const raw = String(stylePrompt || '').trim();
  if (!raw) return '';
  if (preset && preset.prompt && raw.includes(preset.prompt)) {
    return raw.replace(preset.prompt, '').replace(/^[\s，,、；;+＋]+/, '').trim();
  }
  return raw;
}

/** 场景描述输出清洗：去代码围栏/前缀/包裹引号，压缩空行。 */
export function sanitizeSceneDescription(raw, { max = 500 } = {}) {
  let s = String(raw ?? '').replace(/\r\n?/g, '\n').trim();
  s = s.replace(/^```[a-zA-Z]*\s*/m, '').replace(/```\s*$/m, '').trim();
  s = s.replace(/^(画面情节描述|场景描述|画面描述|描述|画面)\s*[:：]\s*/, '');
  if ((s.startsWith('“') && s.endsWith('”')) || (s.startsWith('「') && s.endsWith('」')) || (s.startsWith('"') && s.endsWith('"'))) s = s.slice(1, -1).trim();
  s = s.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
  if (s.length > max) s = `${s.slice(0, max - 1)}…`;
  return s;
}

/** 根据人物、项目、章节、大纲拼出画面情节描述上下文。 */
function characterTextOf(c) {
  if (!c) return '';
  const lines = [];
  const head = [c.name, c.role, c.identity].filter(Boolean).join(' · ');
  if (head) lines.push(`姓名/定位：${head}`);
  if (Array.isArray(c.traits) && c.traits.length) lines.push(`性格关键词：${c.traits.join('、')}`);
  if (Array.isArray(c.appearance) && c.appearance.length) lines.push(`外貌特征：${c.appearance.join('；')}`);
  if (c.motivation) lines.push(`动机：${oneLine(c.motivation, 120)}`);
  if (c.flaw) lines.push(`弱点：${oneLine(c.flaw, 80)}`);
  if (Array.isArray(c.relations) && c.relations.length) lines.push(`人物关系：${c.relations.slice(0, 6).map((r) => `${r.with || ''}（${r.relation || ''}）`).join('；')}`);
  if (c.currentState) lines.push(`当前状态：${oneLine(c.currentState, 150)}`);
  if (c.short) lines.push(`简介：${oneLine(c.short, 180)}`);
  if (c.detailed) lines.push(`详细设定：${oneLine(c.detailed, 420)}`);
  return lines.join('\n');
}
function outlineTextOf(outline) {
  if (!outline) return '';
  const lines = [];
  const sc = outline.storyCore || {}; const mp = outline.mainPlot || {};
  if (sc.logline) lines.push(`核心卖点：${oneLine(sc.logline, 180)}`);
  if (sc.theme) lines.push(`主题：${oneLine(sc.theme, 80)}`);
  if (sc.hook) lines.push(`钩子：${oneLine(sc.hook, 120)}`);
  const beats = [['inciting', '激励事件'], ['turn1', '转折一'], ['midpoint', '中点'], ['turn2', '转折二'], ['climax', '高潮'], ['ending', '结局']].filter(([k]) => mp[k]).map(([k, l]) => `${l}：${oneLine(mp[k], 80)}`);
  if (beats.length) lines.push(`主线：${beats.join('；')}`);
  const vols = Array.isArray(outline.volumes) ? outline.volumes : [];
  const chapterLines = [];
  for (const v of vols) {
    for (const ch of Array.isArray(v.chapters) ? v.chapters : []) {
      if (chapterLines.length >= 30) break;
      chapterLines.push(`${Number(ch.index ?? chapterLines.length) + 1}. ${ch.title || ''}${ch.goal ? `：${oneLine(ch.goal, 70)}` : ''}${ch.keyEvent ? `（${oneLine(ch.keyEvent, 50)}）` : ''}`);
    }
  }
  if (chapterLines.length) lines.push(`分章大纲：\n${chapterLines.join('\n')}`);
  const fores = Array.isArray(outline.foreshadowing) ? outline.foreshadowing.slice(0, 6) : [];
  if (fores.length) lines.push(`伏笔：${fores.map((f) => oneLine(f.content || f, 50)).filter(Boolean).join('；')}`);
  return lines.join('\n');
}

/**
 * 画图工坊提示词（确定性拼装）：画面情节描述（用户可改，最高优先）→ 用户自定义画风提示词（画风内最高优先）→ 预设画风 → 人物外貌设定 → 画质/构图约束。
 */
export function buildArtPrompt({ project, character, sceneDescription, preset, stylePrompt, aspect = 'portrait', size }) {
  const parts = [];
  const asp = ASPECTS[aspect] || ASPECTS.portrait;
  parts.push(`画面情节描述（最高优先，用户已确认）：${oneLine(sceneDescription, 900)}`);
  if (stylePrompt) parts.push(`画风要求（用户自定义，优先级最高）：${oneLine(stylePrompt, 400)}`);
  if (preset) parts.push(`画风预设（${preset.name}）：${preset.prompt}`);
  if (character) {
    const who = [character.name, character.role, character.identity].filter(Boolean).join('，');
    const looks = Array.isArray(character.appearance) && character.appearance.length ? `；外貌：${character.appearance.slice(0, 5).join('；')}` : '';
    const traits = Array.isArray(character.traits) && character.traits.length ? `；气质：${character.traits.slice(0, 5).join('、')}` : '';
    parts.push(`人物设定：${who}${looks}${traits}`);
  }
  const isPortrait = !character || String(character.role || '').includes('主角');
  parts.push(`构图与画质：${asp.phrase}，单人${isPortrait ? '人物立绘/插画' : '人物插画'}，${size ? `画幅比例 ${size}` : asp.label}，主体清晰，五官与手部结构准确，服饰与设定相符，光影自然，细节丰富，高质量插画。`);
  parts.push('画面中不要出现任何文字、字幕、水印、签名或 logo。');
  let prompt = parts.join('\n');
  if (prompt.length > 2400) prompt = prompt.slice(0, 2400);
  return prompt;
}

/**
 * 画图工坊服务（里程碑 5）：
 * - 画风预设与作品默认画风；
 * - 画面情节描述（官方 LLM 轻量调用，freeform 时只具体化用户描述）；
 * - 画图生成（ImageAdapter 硅基流动；人物图 / 自由创作；竖/方/横图；保存进项目图片库；人物图鉴形象图 asPortrait 联动）；
 * - 插入到章节（文末追加图片标记并生成新版本）。
 */
export class ArtService {
  constructor({ store, llm, settings, image, logger, imageLibrary, chapterService, characterService, now = () => new Date() }) {
    this.store = store;
    this.llm = llm;
    this.settings = settings;
    this.image = image;
    this.logger = logger;
    this.imageLibrary = imageLibrary;
    this.chapterService = chapterService;
    this.characterService = characterService;
    this.now = now;
  }

  getStylePresets() {
    const groups = ['anime', 'common'].map((g) => ({ id: g, label: GROUP_LABELS[g], presets: ART_STYLE_PRESETS.filter((p) => p.group === g) }));
    return {
      groups,
      presets: ART_STYLE_PRESETS.map((p) => ({ ...p, groupLabel: GROUP_LABELS[p.group] || p.group })),
      aspects: Object.entries(ASPECTS).map(([id, a]) => ({ id, label: a.label, size: a.size })),
    };
  }

  _styleFields(project, input) {
    const hasExplicit = Object.prototype.hasOwnProperty.call(input, 'stylePreset') || Object.prototype.hasOwnProperty.call(input, 'stylePrompt');
    let presetId = null; let stylePrompt = '';
    if (!hasExplicit && project.artStyle) {
      presetId = project.artStyle.presetId || null;
      stylePrompt = String(project.artStyle.stylePrompt || '');
    } else {
      if (input.stylePreset !== undefined && input.stylePreset !== null && input.stylePreset !== '') {
        if (typeof input.stylePreset !== 'string' || input.stylePreset.length > 80) throw vErr('stylePreset', 'stylePreset 必须是画风预设 id（≤80 字）');
        const p = findPreset(input.stylePreset);
        if (!p) throw vErr('stylePreset', `未知的画风预设：${input.stylePreset}`);
        presetId = p.id;
      }
      if (input.stylePrompt !== undefined && input.stylePrompt !== null) {
        if (typeof input.stylePrompt !== 'string') throw vErr('stylePrompt', 'stylePrompt 必须是字符串');
        if (input.stylePrompt.length > MAX_STYLE_PROMPT) throw vErr('stylePrompt', `stylePrompt 长度不能超过 ${MAX_STYLE_PROMPT}`);
        stylePrompt = cleanText(input.stylePrompt, MAX_STYLE_PROMPT);
      }
    }
    const preset = presetId ? findPreset(presetId) : null;
    // 用户自定义画风提示词 = 输入框内容去掉与预设重复的部分（用户仍可完全改写；改写后就是纯自定义）
    const custom = splitCustomStyle(preset, stylePrompt);
    return { preset, stylePrompt: custom, stylePresetId: preset?.id || null, styleName: preset?.name || (custom ? '自定义画风' : null), style: styleLabel(preset, custom) };
  }

  /**
   * 设置/清除作品默认画风（存 project.artStyle）。
   * @param {string} projectId
   * @param {{stylePreset?: string|null, stylePrompt?: string}} patch
   */
  async setDefaultStyle(projectId, patch = {}) {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw vErr('body', '请求体必须是对象');
    for (const key of Object.keys(patch)) if (!['stylePreset', 'stylePrompt'].includes(key)) throw vErr(key, `不支持的字段：${key}`);
    if (!Object.prototype.hasOwnProperty.call(patch, 'stylePreset') && !Object.prototype.hasOwnProperty.call(patch, 'stylePrompt')) throw vErr('body', '没有可更新的字段（stylePreset 或 stylePrompt）');
    if (patch.stylePreset !== undefined && patch.stylePreset !== null && typeof patch.stylePreset !== 'string') throw vErr('stylePreset', 'stylePreset 必须是字符串或 null');
    if (patch.stylePrompt !== undefined && patch.stylePrompt !== null && typeof patch.stylePrompt !== 'string') throw vErr('stylePrompt', 'stylePrompt 必须是字符串');
    const presetRaw = patch.stylePreset === undefined ? null : patch.stylePreset;
   const stylePromptRaw = patch.stylePrompt === undefined ? '' : patch.stylePrompt;
    if (typeof stylePromptRaw === 'string' && stylePromptRaw.length > MAX_STYLE_PROMPT) throw vErr('stylePrompt', `stylePrompt 长度不能超过 ${MAX_STYLE_PROMPT}`);
    const stylePrompt = cleanText(stylePromptRaw, MAX_STYLE_PROMPT);
    let preset = null;
    if (presetRaw) {
      preset = findPreset(presetRaw);
      if (!preset) throw vErr('stylePreset', `未知的画风预设：${String(presetRaw).slice(0, 40)}`);
    }
    const custom = splitCustomStyle(preset, stylePrompt);
    const artStyle = preset || custom ? {
      presetId: preset?.id || null, presetName: preset?.name || null, presetPrompt: preset?.prompt || null,
      stylePrompt: custom, style: styleLabel(preset, custom), updatedAt: this.now().toISOString(),
    } : null;
    const project = await this.store.mutateProject(projectId, (p) => { p.artStyle = artStyle; return p; });
    this.logger?.info?.('作品默认画风已更新', { projectId, hasDefault: Boolean(artStyle) });
    return { project, artStyle };
  }

  /**
   * 生成「画面情节描述」（LLM；调用失败不写任何数据）。
   * @param {string} projectId
   * @param {{characterId?:string, chapterId?:string, chapterIds?:string[], hint?:string, freeform?:boolean, signal?:AbortSignal}} input
   *   v0.5.0：chapterIds 多选参考章节（≤5，去重；与旧 chapterId 可同时传/兼容，合并后 ≤5）；按章号顺序读取摘录。
   */
  async generateSceneDescription(projectId, input = {}) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw vErr('body', '请求体必须是对象');
    for (const key of Object.keys(input)) if (!['characterId', 'chapterId', 'chapterIds', 'hint', 'freeform', 'override'].includes(key) && key !== 'signal') throw vErr(key, `不支持的参数：${key}`);
    const freeform = input.freeform === true;
    if (input.freeform !== undefined && typeof input.freeform !== 'boolean') throw vErr('freeform', 'freeform 必须是布尔值');
    if (input.hint !== undefined && typeof input.hint !== 'string') throw vErr('hint', 'hint 必须是字符串');
    if (typeof input.hint === 'string' && input.hint.length > MAX_HINT) throw vErr('hint', `hint 长度不能超过 ${MAX_HINT}`);
    const hint = cleanText(input.hint || '', MAX_HINT);
    if (input.characterId !== undefined && typeof input.characterId !== 'string') throw vErr('characterId', 'characterId 必须是字符串');
    if (input.chapterId !== undefined && typeof input.chapterId !== 'string') throw vErr('chapterId', 'chapterId 必须是字符串');
    // v0.5.0：参考章节多选校验与去重（原始数组 >5 即 400；非法元素按现有惯例 400 VALIDATION_ERROR）
    const rawRefIds = [];
    if (input.chapterIds !== undefined) {
      if (!Array.isArray(input.chapterIds)) throw vErr('chapterIds', 'chapterIds 必须是字符串数组');
      if (input.chapterIds.some((id) => typeof id !== 'string' || !id)) throw vErr('chapterIds', 'chapterIds 只能包含非空章节 id 字符串');
      if (input.chapterIds.length > MAX_REF_CHAPTERS) throw vErr('chapterIds', `参考章节最多选择 ${MAX_REF_CHAPTERS} 章`);
      rawRefIds.push(...input.chapterIds);
    }
    if (input.chapterId) rawRefIds.push(input.chapterId);
    const refChapterIdsRaw = [...new Set(rawRefIds)];
    if (refChapterIdsRaw.length > MAX_REF_CHAPTERS) throw vErr('chapterIds', `参考章节最多选择 ${MAX_REF_CHAPTERS} 章`);
    if (freeform && input.characterId) throw vErr('characterId', '自由创作模式不需要指定人物');
    if (freeform && !hint) throw vErr('hint', '自由创作请先写下画面描述，再让 AI 写得更具体');
    const project = await this.store.getProject(projectId);
    const bible = await this.store.getBible(projectId);
    let character = null;
    if (input.characterId) {
      character = (bible.characters || []).find((c) => c.id === input.characterId);
      if (!character) throw new AppError(ErrorCodes.CHARACTER_NOT_FOUND, '人物不存在', { status: 404, details: { characterId: input.characterId } });
    }
    const outline = await this.store.getOutline(projectId).catch(() => null);
    let chapterText = '';
    let chapterIds = [];
    if (refChapterIdsRaw.length) {
      const chapters = await this.store.getChapters(projectId);
      const found = refChapterIdsRaw.map((id) => {
        const ch = chapters.find((c) => c.id === id);
        if (!ch) throw new AppError(ErrorCodes.CHAPTER_NOT_FOUND, '章节不存在', { status: 404, details: { chapterId: id, chapterIds: refChapterIdsRaw } });
        return ch;
      });
      // 按章号顺序（章节 index 升序）读取：每章摘录 ≤1500 字，合计 ≤4500 字，带章号/标题
      found.sort((a, b) => (Number(a.index) || 0) - (Number(b.index) || 0));
      chapterIds = found.map((c) => c.id);
      const parts = [];
      let remain = MAX_REF_TOTAL_CHARS;
      for (const ch of found) {
        if (remain <= 0) break;
        const plain = extractPlainText(ch.content || '');
        if (!plain) continue;
        const excerpt = plain.slice(0, Math.min(MAX_REF_CHAPTER_CHARS, remain));
        if (!excerpt) continue;
        parts.push(`【第 ${(Number(ch.index) || 0) + 1} 章 ${ch.title || ''}】\n${excerpt}`);
        remain -= excerpt.length;
      }
      chapterText = parts.join('\n\n');
    }
    const modeLabel = project.writingMode === 'fanfic' ? '同人续写·改写' : '原创参照';
    this.llm.ensureConfigured('art.scene', input.override || null);
    const messages = buildSceneDescriptionMessages({
      projectTitle: project.title, genre: project.genre || '', modeLabel,
      characterText: character ? characterTextOf(character) : '',
      outlineText: outline ? outlineTextOf(outline) : '',
      chapterText, hint, freeform,
    });
    const started = Date.now();
    const res = await this.llm.chat({
      messages, taskId: 'art.scene', override: input.override || null,
      temperature: 0.75, maxTokens: 700, timeoutMs: 60000, retries: 1,
      label: '场景描述', signal: input.signal,
    });
    const sceneDescription = sanitizeSceneDescription(res?.content || '');
    if (sceneDescription.length < 10) {
      throw new AppError(ErrorCodes.MODEL_BAD_RESPONSE, '文本模型没有返回有效的画面情节描述，请重试或直接手写描述', { status: 502 });
    }
    this.logger?.info?.('画面情节描述已生成', { projectId, characterId: input.characterId || null, freeform, chapterCount: chapterIds.length, ms: Date.now() - started, model: res?.model || null });
    return {
      sceneDescription, model: res?.model || null, freeform,
      characterId: input.characterId || null,
      chapterId: chapterIds[0] || null, // 兼容旧单值字段（多选时为首章）
      chapterIds, // v0.5.0：实际参与参考的章节（按章号顺序）
      usage: res?.usage || null,
    };
  }

  _notConfiguredError() {
    return new AppError(ErrorCodes.IMAGE_MODEL_NOT_CONFIGURED, '画图模型未配置：请到「设置 → 模型与思考」为提供商通道填写 API Key，并确认「画图」任务分配了 image 能力模型', {
      status: 400, details: { setting: 'imageModel.apiKey', channelsSetting: 'channels', taskId: 'image.generate' },
    });
  }

  /**
   * 生成图片并写入项目图片库（type:'generated'）。asPortrait=true 时同时设为该人物当前形象图（source:'character'）。
   * @param {string} projectId
   * @param {object} input {characterId?, sceneDescription, stylePreset?, stylePrompt?, caption?, freeform?, aspect?, size?, seed?, asPortrait?, signal?}
   */
  async generateImage(projectId, input = {}) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw vErr('body', '请求体必须是对象');
    for (const key of Object.keys(input)) if (!SENSITIVE_KEYS.has(key) && key !== 'signal') throw vErr(key, `不支持的参数：${key}`);
    if (typeof input.sceneDescription !== 'string') throw vErr('sceneDescription', '请先填写画面情节描述（sceneDescription 必须是字符串）');
    const sceneDescription = cleanText(input.sceneDescription, MAX_SCENE + 1);
    if (!sceneDescription) throw vErr('sceneDescription', '请先填写画面情节描述（或先生成画面情节描述）');
    if (sceneDescription.length > MAX_SCENE) throw vErr('sceneDescription', `画面情节描述不能超过 ${MAX_SCENE} 字`);
    if (input.freeform !== undefined && typeof input.freeform !== 'boolean') throw vErr('freeform', 'freeform 必须是布尔值');
    if (input.asPortrait !== undefined && typeof input.asPortrait !== 'boolean') throw vErr('asPortrait', 'asPortrait 必须是布尔值');
    if (input.characterId !== undefined && input.characterId !== null && typeof input.characterId !== 'string') throw vErr('characterId', 'characterId 必须是字符串');
    const characterId = input.characterId || null;
    const asPortrait = input.asPortrait === true;
    if (asPortrait && !characterId) throw vErr('characterId', '生成人物形象图必须指定 characterId');
    const freeform = input.freeform === true;
    if (freeform && characterId) throw vErr('characterId', '自由创作模式不需要指定人物');
    if (input.caption !== undefined && input.caption !== null) {
      if (typeof input.caption !== 'string') throw vErr('caption', 'caption 必须是字符串');
      if (input.caption.length > MAX_CAPTION) throw vErr('caption', `caption 长度不能超过 ${MAX_CAPTION}`);
    }
    const aspect = input.aspect === undefined ? 'portrait' : String(input.aspect);
    if (!ASPECTS[aspect]) throw vErr('aspect', 'aspect 只能是 portrait（竖图）/ square（方图）/ landscape（横图）');
    if (input.size !== undefined && input.size !== null && (typeof input.size !== 'string' || !/^\d{2,5}x\d{2,5}$/.test(input.size))) throw vErr('size', 'size 必须形如 1024x1536');
    if (input.seed !== undefined && input.seed !== null && !Number.isInteger(input.seed)) throw vErr('seed', 'seed 必须是整数');

    const project = await this.store.getProject(projectId);
    const bible = await this.store.getBible(projectId);
    let character = null;
    if (characterId) {
      character = (bible.characters || []).find((c) => c.id === characterId);
      if (!character) throw new AppError(ErrorCodes.CHARACTER_NOT_FOUND, '人物不存在', { status: 404, details: { characterId } });
    }
    try {
      this.image.ensureConfigured({ taskId: 'image.generate', override: input.override || null });
    } catch (err) {
      if (err?.code === ErrorCodes.MODEL_NOT_CONFIGURED) throw this._notConfiguredError();
      throw err;
    }
    const { preset, stylePrompt, stylePresetId, styleName, style } = this._styleFields(project, input);
    const cfg = this.settings.getEffective().imageModel || {};
    const requestedSize = input.size || ASPECTS[aspect].size;
    const chain = [...new Set([requestedSize, ...(aspect === 'portrait' ? [cfg.characterSize || '1024x1536'] : []), ...FALLBACK_SIZES])].filter((s) => /^\d{2,5}x\d{2,5}$/.test(s));
    const fullPrompt = buildArtPrompt({ project, character, sceneDescription, preset, stylePrompt, aspect, size: requestedSize });
    const negativePrompt = '文字, 字幕, 水印, 签名, logo, 低清晰度, 变形的手指, 多余肢体, 五官错位';
    let result = null; let usedSize = null; let lastErr = null; const sizesTried = [];
    for (const trySize of chain) {
      sizesTried.push(trySize);
      try {
        result = await this.image.generate({
          prompt: fullPrompt, negativePrompt, size: trySize,
          seed: Number.isInteger(input.seed) ? input.seed : undefined, timeoutMs: 150000, signal: input.signal,
          taskId: 'image.generate', override: input.override || null,
          n: 1, // v0.5.0：每次只生成/保存 1 张（上游 batch_size=1），失败给错误、用户自行重画
        });
        usedSize = trySize;
        break;
      } catch (err) {
        lastErr = err;
        if (err?.code === ErrorCodes.MODEL_BAD_REQUEST) {
          this.logger?.warn?.('画图尺寸被上游拒绝，尝试下一个尺寸', { projectId, size: trySize, message: err?.message });
          continue;
        }
        break;
      }
    }
    if (!result) {
      if (lastErr?.code === ErrorCodes.MODEL_BAD_REQUEST) {
        throw new AppError(ErrorCodes.MODEL_BAD_REQUEST, `画图请求被上游拒绝（已尝试尺寸：${sizesTried.join('、')}）：${lastErr.message}`, { status: 400, details: { sizesTried } });
      }
      throw lastErr || new AppError(ErrorCodes.MODEL_UPSTREAM_ERROR, '画图失败：上游没有返回图片', { status: 502 });
    }
    const img = result.images[0];
    const ext = img.mime === 'image/jpeg' ? 'jpg' : (img.mime === 'image/webp' ? 'webp' : 'png');
    const idPart = `${Date.now().toString(36)}_${randomToken(4)}`;
    const fileName = `art_${idPart}.${ext}`;
    const buffer = await fsp.readFile(img.absolutePath);
    const dims = readImageDimensions(buffer, img.mime);
    const createdAt = this.now().toISOString();
    const defaultCaption = asPortrait ? `${character.name}·形象图` : (character ? `${character.name}·插画` : '自由创作·插画');
    const caption = input.caption !== undefined && input.caption !== null && input.caption.trim() ? input.caption.trim() : defaultCaption;
    const record = await this.imageLibrary.registerGenerated(projectId, {
      fileName, buffer, mime: img.mime || 'image/png', characterId,
      caption, sceneDescription,
      style, styleName, stylePrompt: stylePrompt || null, stylePresetId,
      prompt: fullPrompt, model: result.model || null, requestedModel: result.requestedModel || null, fallbackUsed: Boolean(result.fallbackUsed),
      size: usedSize, aspect, freeform: freeform || !characterId,
      width: dims.width, height: dims.height, createdAt,
      source: asPortrait ? 'character' : 'gallery',
    });
    await fsp.rm(img.absolutePath, { force: true }).catch(() => {});
    let characterOut = null;
    if (asPortrait) {
      const bibleImage = {
        fileName: record.file, path: `images/${record.file}`, source: 'generated', prompt: fullPrompt,
        model: record.model, requestedModel: record.requestedModel, fallbackUsed: record.fallbackUsed, size: usedSize,
        seed: img.seed ?? null, mime: record.mime, bytes: record.bytes, width: record.width, height: record.height,
        sceneDescription, style, styleName, stylePrompt: stylePrompt || null, stylePresetId, libraryId: record.id, createdAt,
      };
      const out = await this.characterService._appendImage(projectId, characterId, bibleImage, { skipLibrary: true });
      characterOut = out.character;
    }
    this.logger?.info?.('画图工坊已生成图片', { projectId, imageId: record.id, characterId, asPortrait, model: record.model, size: usedSize, fallbackUsed: record.fallbackUsed, width: record.width, height: record.height });
    return {
      image: record, libraryImage: record, character: characterOut,
      meta: { model: record.model, requestedModel: record.requestedModel, fallbackUsed: record.fallbackUsed, size: usedSize, sizesTried, width: record.width, height: record.height, aspect },
    };
  }

  /**
   * 把图片插入章节文末（独占行图片标记，宽度 medium；默认图注= caption 或画面情节描述），生成新版本。
   * @param {string} projectId
   * @param {string} imageId
   * @param {{chapterId:string, caption?:string}} input
   */
  async insertIntoChapter(projectId, imageId, input = {}) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw vErr('body', '请求体必须是对象');
    for (const key of Object.keys(input)) if (!['chapterId', 'caption'].includes(key)) throw vErr(key, `不支持的参数：${key}`);
    if (typeof input.chapterId !== 'string' || !input.chapterId) throw vErr('chapterId', '请选择要插入的章节');
    if (input.caption !== undefined && typeof input.caption !== 'string') throw vErr('caption', 'caption 必须是字符串');
    await this.store.getProject(projectId);
    const image = await this.imageLibrary.get(projectId, imageId);
    const chapters = await this.store.getChapters(projectId);
    const chapter = chapters.find((c) => c.id === input.chapterId);
    if (!chapter) throw new AppError(ErrorCodes.CHAPTER_NOT_FOUND, '章节不存在', { status: 404, details: { chapterId: input.chapterId } });
    const rawCaption = input.caption !== undefined ? input.caption : (image.caption || image.sceneDescription || '');
    const caption = sanitizeImageCaption(rawCaption);
    const marker = formatImageMarker({ caption, scheme: 'img', id: imageId, width: 'medium' });
    const existing = String(chapter.content || '').replace(/\s+$/, '');
    const content = existing ? `${existing}\n\n${marker}` : marker;
    const saved = await this.chapterService.saveManual({ projectId, chapterId: input.chapterId, patch: { content } });
    this.logger?.info?.('图片已插入章节文末', { projectId, imageId, chapterId: input.chapterId, versionId: saved.version?.versionId || null });
    return { chapter: saved.chapter, version: saved.version, imageId, marker, position: 'end' };
  }
}
