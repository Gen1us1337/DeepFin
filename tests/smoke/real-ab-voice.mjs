#!/usr/bin/env node
/**
 * v0.5.0 去 AI 味 P0+P1 小样本 A/B（真实模型；笔记 08 §5.9）。
 * - 读取项目根 .env.local（不打印任何密钥），通过隔离临时数据目录 + 随机端口启动 app（仅用其真实 LLMAdapter；端口不是 8787）。
 * - 旧提示词/上下文从 git HEAD（v0.4.3）导出到 tests/.tmp/ab-old/（纯函数模块重写绝对 import）。
 * - 同作品/同大纲/同温度/同 thinking=off，各写 2 章（第 2、3 章；旧 vs 新共 4 次调用）。
 * - 统计：套话词命中/千字、AI 味句式命中、段尾升华/预告、对话万能声线、句长变异系数、耗时、usage 与费用估算。
 * - 结果写 tests/smoke/last-ab-voice.json（gitignore），stdout 只输出脱敏摘要（不含密钥；作品为脚本内置样例）。
 */
import fsp from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { loadEnvFile } from '../../src/config/env.js';
import { startTestApp } from '../helpers.mjs';
import { scanClicheWords, DEFAULT_CLICHE_WORDS, avoidWordsForText } from '../../src/taste/clicheWords.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const RESULT_FILE = path.join(ROOT, 'tests', 'smoke', 'last-ab-voice.json');
const OLD_DIR = path.join(ROOT, 'tests', '.tmp', 'ab-old');

async function importOld(name, rewrites = []) {
  let src = execFileSync('git', ['show', `HEAD:src/${name}`], { cwd: ROOT, encoding: 'utf8' });
  for (const [a, b] of rewrites) src = src.replaceAll(a, b);
  const out = path.join(OLD_DIR, path.basename(name, '.js') + '.mjs');
  await fsp.writeFile(out, src, 'utf8');
  return import(pathToFileURL(out).href);
}

function statText(text) {
  const t = String(text || '');
  const plain = t.replace(/^## .*$/gm, '').trim();
  const words = plain.replace(/\s+/g, '').length;
  const sentences = plain.split(/[。！？!?…]+/).map((s) => s.replace(/\s+/g, '')).filter((s) => s.length >= 2);
  const lens = sentences.map((s) => s.length);
  const mean = lens.length ? lens.reduce((a, b) => a + b, 0) / lens.length : 0;
  const sd = lens.length ? Math.sqrt(lens.reduce((a, b) => a + (b - mean) ** 2, 0) / lens.length) : 0;
  const cv = mean ? sd / mean : 0;
  const per1000 = (n) => (words ? Math.round((n / words) * 1000 * 10) / 10 : 0);
  const cliche = scanClicheWords(plain, DEFAULT_CLICHE_WORDS);
  const patterns = {
    notAbutB: (plain.match(/不是[^。！？\n]{1,24}?(而是|，是)/g) || []).length,
    withSuffix: (plain.match(/，带着[^。！？\n]{1,16}/g) || []).length,
    voiceNotLoud: (plain.match(/声音不大[^。！？\n]{0,12}却/g) || []).length,
    asIf: (plain.match(/(仿佛|犹如|宛若)[^。！？\n]{1,20}一般/g) || []).length,
    tellEmotion: (plain.match(/(他|她)(感到|意识到|知道|终于明白)/g) || []).length,
    microExpr: (plain.match(/(眼中闪过|嘴角勾起|呼吸一滞|指节泛白|瞳孔微缩|眼神复杂)/g) || []).length,
    climaxTail: (plain.match(/(这一刻|终于明白|命运的|才刚刚开始|他不知道的是|更大的风暴即将来临)/g) || []).length,
    softVoiceTags: (plain.match(/(轻声说|沉声说|沉声道|淡淡道|缓缓道|轻声|沉声)/g) || []).length,
    exclaim: (plain.match(/[！!]/g) || []).length,
  };
  return { words, sentences: lens.length, avgSentence: Math.round(mean * 10) / 10, sentenceCv: Math.round(cv * 1000) / 1000, clicheHits: cliche.total, clichePer1000: per1000(cliche.total), clicheTop: cliche.hits.slice(0, 8).map((h) => `${h.word}×${h.count}`), patterns };
}

function sliceQuote(text, fromEnd = false, n = 420) {
  const s = String(text || '').replace(/\s+/g, ' ').trim();
  return s.length <= n ? s : (fromEnd ? '…' + s.slice(-n) : s.slice(0, n) + '…');
}

const PREV_CHAPTER = `## 第 1 章 旧钟\n\n雾从港口漫上来的时候，邮局里只剩一盏灯。林晚把最后一摞退信按邮戳码齐，手指在纸边停了一下。\n\n“又是他的？”周叙白站在门口，没有进来。\n\n“不是。”她把信塞进最下面一格抽屉。\n\n门外有人推着板车经过，铁轮在石板上刮出一串声音。林晚低头去够抽屉的铜把手，够了两下才碰到。\n\n“你晚饭吃了没。”\n\n“吃了。”\n\n周叙白把手里那只搪瓷缸放到柜台上，缸底还温着。她没有看他，只把算盘拨回去，珠子碰了两声。\n\n“我先走了。”\n\n“嗯。”\n\n门关上的时候，玻璃上的雾被带下来一道。林晚把搪瓷缸挪到手边，喝了一口，才发现是红糖水。\n\n“行吧。”她对着空柜台说。` + '雾从防波堤那边漫过来，路灯的光被压得很低。她把今天最后一封退信放进帆布包，锁门时发现锁孔有点涩，钥匙转进去又拔出来，重新插了一次。码头那边的渡船拉了一声笛，有人在喊收摊，塑料布被风掀起来，又落回去。她沿着石阶往下走，路过卖热豆浆的小摊，摊主正把剩下的半桶倒进沟里，热气在冷空气里散开。她站了一会儿，说：“明天还来吗？”摊主说：“来啊，七点。”她点点头，把围巾往上拉了拉，转身走进雾里。拐角的旧钟停在七点一刻，指针上积了一层灰，旁边的墙上贴着一张褪色的通知，边角卷起来，露出底下另一张更旧的纸。她伸手把通知按平，站在原地听了一会儿，只有海浪和水滴的声音。';

async function main() {
  const result = { ranAt: new Date().toISOString(), ok: false, error: null, model: null, params: { chapters: 2, temperature: 0.85, thinking: 'off', targetWords: 700 }, rows: [], totals: {}, cost: {} };
  await fsp.mkdir(OLD_DIR, { recursive: true });
  const env = {};
  loadEnvFile(path.join(ROOT, '.env.local'), { target: env });
  if (!env.LLM_API_KEY && !env.DEEPSEEK_API_KEY) {
    result.error = '未在 .env.local 找到 LLM_API_KEY，跳过真实 A/B（不发起任何调用）';
    await fsp.mkdir(path.dirname(RESULT_FILE), { recursive: true });
    await fsp.writeFile(RESULT_FILE, JSON.stringify(result, null, 2));
    console.log(result.error);
    return;
  }
  const oldPrompts = await importOld('creation/prompts.js');
  const oldCtx = await importOld('creation/context.js', [
    ["from '../retrieval/bm25.js'", `from '${pathToFileURL(path.join(ROOT, 'src', 'retrieval', 'bm25.js')).href}'`],
    ["from './contentMarkdown.js'", `from '${pathToFileURL(path.join(ROOT, 'src', 'creation', 'contentMarkdown.js')).href}'`],
  ]);
  const oldCliche = await importOld('taste/clicheWords.js');
  const newPrompts = await import('../../src/creation/prompts.js');
  const newCtx = await import('../../src/creation/context.js');

  const ctx = await startTestApp({ env: { ...env, DEEPFIN_DISABLE_UPDATE_CHECK: '1' } });
  try {
    const llm = ctx.app.services.llm;
    if (!llm.isConfigured()) { result.error = '当前 .env.local 未配置可用文本模型通道，跳过真实 A/B'; console.log(result.error); return; }
    // 固定样例（脚本内置；与用户数据无关）
    const project = { title: '雾港来信', genre: '悬疑', writingMode: 'original', profileIds: ['b_demo'], perspective: '第三人称限知', rating: '全年龄' };
    const profile = {
      bookTitle: '雾港样例', overall: '克制、留白，日常动作与对话推进。',
      style: [
        { dimension: '句法', conclusion: '长短句交错', quotes: [{ text: '“你晚饭吃了没。”' }, { text: '林晚把搪瓷缸挪到手边，喝了一口。' }] },
        { dimension: '对白', conclusion: '短促、答非所问', quotes: [{ text: '“行吧。”她对着空柜台说。' }] },
      ],
      structure: [], content: [], avoids: [],
      plot_type_profiles: [{ type: '克制留白', how_it_is_written: '以物件和停顿推进', quotes: [{ text: '缸底还温着。' }] }],
      userSupplement: '',
    };
    const bookStore = { getMeta: async () => ({ title: '雾港样例' }), getProfile: async () => profile };
    const globalTaste = { getView: async () => ({ generatedAt: '2027-01-01T00:00:00Z', summary: '喜欢日常叙述与克制对白', style_prefs: [{ pref: '白描', confidence: '高', books: 2, quotes: [{ text: '“明天还来吗？”摊主说：“来啊，七点。”' }] }], plot_type_prefs: [], content_prefs: [], avoids: [], diversity_note: '默认偏好' }) };
    const bible = {
      storyCore: { logline: '雾港邮局女职员等一封迟到的信', theme: '等待与开口', hook: '旧钟重新走动' },
      mainPlot: { inciting: '周叙白回港', climax: '两人在渡口读信' },
      characters: [
        { id: 'ch1', name: '林晚', role: '主角', identity: '邮局职员', appearance: ['旧橡皮筋', '蓝布围裙'], traits: ['克制', '嘴硬心软'], motivation: '等一封迟到三年的回信', flaw: '不肯先开口', speechTics: '话少、不解释；口头禅「行吧」「没事」', speechExamples: ['行吧。', '……随你。'], speechAvoid: '网络热词、长段说教', currentState: '还在等', appearIn: ['第 1 章', '第 2 章', '第 3 章'], arc: '等待→主动' },
        { id: 'ch2', name: '周叙白', role: '核心配角', identity: '离港三年的旧友', appearance: ['旧灰大衣'], traits: ['迟疑', '爱反问'], detailed: '句子短，紧张时重复对方的话，不说直白情话。', motivation: '把没说完的话带回来', flaw: '替别人做决定', currentState: '刚回港', appearIn: ['第 1 章', '第 2 章', '第 3 章'] },
      ],
      world: { era: '近现代港口小镇', rules: ['旧钟停摆后从未被修好', '邮局退信按邮戳归档'], locations: ['雾港邮局', '渡口'] },
      timeline: [], foreshadowing: [{ content: '停摆在七点一刻的旧钟', setupChapter: '第 1 章', revealChapter: '第 3 章', status: 'planted' }],
    };
    const chapters = [
      { id: 'c1', index: 0, title: '旧钟', content: PREV_CHAPTER },
      { id: 'c2', index: 1, title: '半枚船票', goal: '周叙白带着半枚船票回到邮局，林晚不接他的话', keyEvent: '两人在旧钟下对质半枚船票的来历', endHook: '林晚在抽屉底层摸到另一张字条', targetWords: 700 },
      { id: 'c3', index: 2, title: '字条', goal: '字条内容被念出一半，两人第一次真正谈起三年前', keyEvent: '周叙白念字条，林晚打断他', endHook: '渡口传来最后一班船的汽笛', targetWords: 700 },
    ];
    const summary = { bookSummary: '林晚在雾港邮局等一封迟到三年的回信；周叙白带着半枚船票回港。', chapterSummaries: [{ index: 0, title: '旧钟', summary: '林晚整理退信，周叙白来送红糖水，两人没说几句就分开。', endingState: '林晚独自喝糖水，锁门下班' }] };
    const examples = [
      { kind: 'chapter', type: '对话', sceneType: '对话', text: '“你晚饭吃了没。”“吃了。”周叙白把搪瓷缸放到柜台上。', bookTitle: '雾港样例' },
      { kind: 'style', type: '句法', sceneType: '氛围', text: '钥匙转进去又拔出来，重新插了一次。', bookTitle: '雾港样例' },
      { kind: 'chapter', type: '叙述', text: '门关上的时候，玻璃上的雾被带下来一道。', bookTitle: '雾港样例' },
    ];
    const rowPlan = [
      { key: 'ch2', chapterIndex: 1 },
      { key: 'ch3', chapterIndex: 2 },
    ];
    const totals = { old: { words: 0, ms: 0, input: 0, output: 0, clicheHits: 0, microExpr: 0, tellEmotion: 0, climaxTail: 0, softVoiceTags: 0 }, new: { words: 0, ms: 0, input: 0, output: 0, clicheHits: 0, microExpr: 0, tellEmotion: 0, climaxTail: 0, softVoiceTags: 0 } };
    for (const plan of rowPlan) {
      const chapter = chapters[plan.chapterIndex];
      const prevChapters = chapters.slice(0, plan.chapterIndex);
      for (const ver of ['old', 'new']) {
        const P = ver === 'old' ? oldPrompts : newPrompts;
        const C = ver === 'old' ? oldCtx : newCtx;
        const CW = ver === 'old' ? oldCliche : { avoidWordsForText, DEFAULT_CLICHE_PATTERNS: [] };
        const taste = await C.buildTasteProfileText({ project, globalTaste, bookStore });
        const recap = C.buildRecap({ chapters: prevChapters, summary, currentIndex: chapter.index });
        const query = `${chapter.title} ${chapter.goal} ${chapter.keyEvent}`;
        const avoidWords = CW.avoidWordsForText(query, ver === 'old' ? oldCliche.DEFAULT_CLICHE_WORDS : DEFAULT_CLICHE_WORDS, { max: 20 });
        const args = {
          userRequest: '按本章大纲写，注意对白像真人，不要用套话。', modeLabel: '原创参照', tasteProfile: taste.text,
          chapterBrief: C.chapterBriefText(chapter), onstageCharacters: C.buildOnstageCharactersText(bible, chapter, '林晚 周叙白'),
          relevantForeshadowing: C.buildRelevantForeshadowingText(bible, chapter), worldRules: C.buildWorldRulesText(bible), recap,
          retrievedExamples: C.formatExamplesForPrompt(examples), targetWords: chapter.targetWords, sourceRefs: '',
          perspective: project.perspective, rating: project.rating, avoidWords,
        };
        if (ver === 'new') {
          args.characterVoiceCards = C.buildCharacterVoiceCards(bible, chapter, '林晚 周叙白');
          args.recentAnchor = C.buildRecentAnchor({ chapters: prevChapters, currentIndex: chapter.index, maxChars: 2400 });
        }
        const messages = P.buildChapterMessages(args);
        const started = Date.now();
        const res = await llm.chat({ messages, taskId: 'chapter.write', temperature: 0.85, maxTokens: 1600, timeoutMs: 240000, retries: 0, thinking: 'off', label: `A/B ${ver} ${plan.key}` });
        const ms = Date.now() - started;
        const content = String(res.content || '').trim();
        const m = statText(content);
        const inTok = Number(res.usage?.promptTokens ?? res.usage?.prompt_tokens ?? 0);
        const outTok = Number(res.usage?.completionTokens ?? res.usage?.completion_tokens ?? 0);
        result.rows.push({ chapter: plan.key, version: ver, model: res.model || null, ms, inputTokens: inTok, outputTokens: outTok, promptChars: messages.reduce((n, x) => n + x.content.length, 0), promptText: messages.map((x) => x.content).join('\n\n'), content, metrics: m });
        for (const k of ['words']) totals[ver][k] += m.words;
        totals[ver].ms += ms; totals[ver].input += inTok; totals[ver].output += outTok;
        totals[ver].clicheHits += m.clicheHits; totals[ver].microExpr += m.patterns.microExpr; totals[ver].tellEmotion += m.patterns.tellEmotion; totals[ver].climaxTail += m.patterns.climaxTail; totals[ver].softVoiceTags += m.patterns.softVoiceTags;
      }
      console.log(`  ✔ ${plan.key} 完成（old/new 各 1 次）`);
    }
    result.model = result.rows[0]?.model || null;
    for (const ver of ['old', 'new']) {
      const t = totals[ver];
      t.clichePer1000 = t.words ? Math.round((t.clicheHits / t.words) * 1000 * 10) / 10 : 0;
    }
    result.totals = totals;
    // 费用估算：官方 DeepSeek flash 高峰价（输入未命中 ¥2/M、输出 ¥8/M；空闲减半）——仅供量级参考，实际以账单为准
    const estimate = (t, inPrice, outPrice) => Math.round(((t.input / 1e6) * inPrice + (t.output / 1e6) * outPrice) * 10000) / 10000;
    result.cost = {
      basis: '官方 DeepSeek flash 高峰价估算：输入未命中 ¥2/M、输出 ¥8/M（空闲时段约减半）；以实际账单为准',
      oldPeakCny: estimate(totals.old, 2, 8), newPeakCny: estimate(totals.new, 2, 8),
      oldOffpeakCny: estimate(totals.old, 1, 4), newOffpeakCny: estimate(totals.new, 1, 4),
      totalPeakCny: estimate({ input: totals.old.input + totals.new.input, output: totals.old.output + totals.new.output }, 2, 8),
    };
    result.ok = result.rows.length === rowPlan.length * 2;
    result.samples = Object.fromEntries(result.rows.map((r) => [`${r.version}_${r.chapter}`, { head: sliceQuote(r.content, false), tail: sliceQuote(r.content, true) }]));
    console.log(`模型：${result.model}；4 次调用完成；估算费用（高峰）¥${result.cost.totalPeakCny}（旧 ¥${result.cost.oldPeakCny} / 新 ¥${result.cost.newPeakCny}）`);
    console.log('指标（旧 → 新）：套话/千字', totals.old.clichePer1000, '→', totals.new.clichePer1000, '；微表情', totals.old.microExpr, '→', totals.new.microExpr, '；心理告知', totals.old.tellEmotion, '→', totals.new.tellEmotion, '；升华/预告', totals.old.climaxTail, '→', totals.new.climaxTail, '；万能声线', totals.old.softVoiceTags, '→', totals.new.softVoiceTags, '；句长CV', result.rows.filter((r)=>r.version==='old').map((r)=>r.metrics.sentenceCv).join('/'), '→', result.rows.filter((r)=>r.version==='new').map((r)=>r.metrics.sentenceCv).join('/'));
    console.log('提示词长度（字符）old → new：', result.rows[0].promptChars, '→', result.rows[1].promptChars);
  } catch (err) {
    result.error = String(err?.message || err).slice(0, 500);
    console.log('A/B 失败：', result.error);
  } finally {
    await ctx.close().catch(() => {});
  }
  await fsp.mkdir(path.dirname(RESULT_FILE), { recursive: true });
  // 去掉模型输出里可能出现的原始控制字符，保证结果 JSON 可被标准解析
  const cleanJson = JSON.stringify(result, (k, v) => (typeof v === 'string' ? v.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '') : v), 2) + '\n';
  await fsp.writeFile(RESULT_FILE, cleanJson);
}

main().catch(async (err) => { console.error(String(err?.stack || err)); process.exit(1); });
