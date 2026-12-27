import { buildReportMarkdown } from './report.js';
import { extractExamplesFromProfile } from './exampleExtract.js';
import { makeQuoteValidator, stripWhitespace } from './validate.js';
import { summarizeProfile } from './analyzer.js';

/** 示例书名（带「示例」标记，UI 可据此展示 badge）。 */
export const SAMPLE_TITLE = '雾港来信（示例）';
export const SAMPLE_AUTHOR = 'DeepFin 示例';

/** 内置示例书正文（原创短篇，约 1100 字，3 章；用于 UI 走查与示例数据）。 */
export const SAMPLE_CHAPTERS = [
  {
    title: '第一章 渡口',
    content:
      '雾从港口漫上来的时候，林晚正把最后一封退信塞进帆布包。邮局的铜铃响了两声，又归于安静。她抬头看了一眼墙上的旧钟，指针停在七点一刻，像一句没有说完的话。' +
      '柜台上的信堆得很高，每一封都写着同一个名字：周叙白。三年前，他从这座港口离开，只留下一张字条和半枚船票。' +
      '林晚把字条折好，放回抽屉最底层；她从不承认自己还在等。窗外的汽笛拖得很长，雾里的灯塔一闪一灭，像有人在远处反复划亮火柴。',
  },
  {
    title: '第二章 半枚船票',
    content:
      '周叙白回来那天，港口没有下雨。他穿着旧灰大衣，站在邮局门口，手里握着另外半枚船票。林晚隔着玻璃看见他，手里的印章落在地上，滚了半圈。' +
      '两个人谁也没有先开口，只有铜铃替他们响了一声。“信都还在吗？”他问。林晚低头整理柜台上的信封，说：“退信都在，别的我忘了。”他说：“那就从退信开始看。”' +
      '她没有接话，却把最上面那封推过去，指尖在信封边缘停了很久。柜台外，渡船拉响汽笛，惊起一群灰白的海鸟。',
  },
  {
    title: '第三章 回信',
    content:
      '夜里，林晚在灯下写了一封没有收信人的回信。她写港口的雾、停摆的旧钟、抽屉底层的字条，也写自己其实记得每一个细节。写到末尾，她把半枚船票压在信纸上，又把信纸抽出来，重新折好。' +
      '第二天清晨，她把信投进邮局门前的邮筒，却没有写周叙白的名字，只写了“渡口”。雾还没有散，灯塔的光落在水面，像一枚迟到了三年的回信。她站在台阶上，第一次觉得等待也可以有一个句号。',
  },
];

/** 示例书的完整正文（章节标题 + 正文，用空行分隔）。 */
export function buildSampleTxt() {
  return SAMPLE_CHAPTERS.map((c) => `${c.title}\n${c.content}`).join('\n\n') + '\n';
}

/** 取某章从 startPhrase 开始到下一个句号（含）的原文句子，保证逐字引用。 */
function pickQuote(chapterIndex, startPhrase) {
  const content = SAMPLE_CHAPTERS[chapterIndex]?.content || '';
  const start = content.indexOf(startPhrase);
  if (start < 0) throw new Error(`示例数据错误：第 ${chapterIndex + 1} 章找不到起始短语「${startPhrase}」`);
  let end = content.indexOf('。', start + startPhrase.length - 1);
  if (end < 0) end = content.length - 1;
  return { text: content.slice(start, end + 1), source: `第 ${chapterIndex + 1} 章` };
}

/** 构建示例单书档案（引文全部来自 SAMPLE_CHAPTERS 并经过校验）。 */
export function buildSampleProfile(bookId, analyzedAt) {
  const chapters = SAMPLE_CHAPTERS;
  const validator = makeQuoteValidator(chapters.map((c) => ({ content: c.content })));
  const q = (...args) => pickQuote(...args);
  const ensure = (quotes) => quotes.map((x) => {
    const v = validator(x.text);
    if (!v.ok) throw new Error(`示例数据错误：引文「${x.text}」未通过原文校验`);
    return { text: x.text, source: x.source };
  });

  const profile = {
    schemaVersion: 1,
    bookId,
    bookTitle: SAMPLE_TITLE,
    author: SAMPLE_AUTHOR,
    analyzedAt,
    model: 'sample（示例数据，未调用模型）',
    sample: true,
    overall: '你偏爱冷峻克制的叙述，把情绪藏在雾、旧钟和船票里，让告别与重逢都轻得像一声汽笛。',
    style: [
      { dimension: '句法', conclusion: '长短句交错，句子收得干净，很少解释人物情绪。', frequency: 2, quotes: ensure([q(0, '雾从港口漫上来的时候'), q(0, '窗外的汽笛拖得很长')]) },
      { dimension: '修辞', conclusion: '以雾、灯塔、旧钟等冷色意象承载情绪，比喻轻而克制。', frequency: 1, quotes: ensure([q(0, '窗外的汽笛拖得很长')]) },
      { dimension: '对白', conclusion: '对白短促，答非所问，用停顿和动作代替直抒胸臆。', frequency: 1, quotes: ensure([q(1, '“信都还在吗？”'), q(1, '她没有接话')]) },
      { dimension: '节奏', conclusion: '叙事舒缓，几乎每段都以声音或光线收束。', frequency: 1, quotes: ensure([q(1, '柜台外，渡船拉响汽笛')]) },
    ],
    structure: [
      { aspect: '推进方式', conclusion: '以物件（退信、船票、旧钟）推动场景，两个人物之间留出大量空白。', frequency: 1, quotes: ensure([q(0, '林晚把字条折好'), q(2, '第二天清晨，她把信投进邮局门前的邮筒')]) },
      { aspect: '钩子', conclusion: '章节结尾用汽笛、海鸟或光线收束，留下余味而非硬悬念。', frequency: 1, quotes: ensure([q(1, '柜台外，渡船拉响汽笛')]) },
      { aspect: '伏笔', conclusion: '半枚船票与停摆的旧钟反复出现，在结尾合并成回信意象。', frequency: 1, quotes: ensure([q(1, '他穿着旧灰大衣'), q(2, '雾还没有散，灯塔的光落在水面')]) },
    ],
    content: [
      { aspect: '主题', conclusion: '等待、迟到的回信与体面的告别。', frequency: 1, quotes: ensure([q(2, '雾还没有散，灯塔的光落在水面')]) },
      { aspect: '人物关系', conclusion: '旧情未明说，靠退信与船票维持若即若离的张力。', frequency: 1, quotes: ensure([q(1, '她没有接话')]) },
      { aspect: '情感走向', conclusion: '从独自等待到主动投递回信，情绪克制地完成闭环。', frequency: 1, quotes: ensure([q(2, '第二天清晨，她把信投进邮局门前的邮筒'), q(2, '她站在台阶上')]) },
    ],
    avoids: [
      { type: '直白抒情', conclusion: '通篇不直接写“我爱你”“我很痛苦”，情绪都借由景物与动作带出。', strength: '强', evidence: '全文未见直接表白的句子。', quotes: ensure([q(0, '窗外的汽笛拖得很长'), q(1, '柜台外，渡船拉响汽笛')]) },
      { type: '激烈冲突', conclusion: '人物重逢也没有争吵或崩溃，连质问都被压到最低。', strength: '强', evidence: '重逢场景只有简短问答与动作停顿。', quotes: ensure([q(1, '她没有接话')]) },
    ],
    plot_type_profiles: [
      {
        type: '克制留白',
        how_it_is_written: '用半枚船票、停摆的旧钟、没有写收信人的回信代替直接表白；对白留白，动作停顿承担情绪。',
        quotes: ensure([q(0, '林晚把字条折好'), q(1, '她没有接话'), q(2, '她站在台阶上')]),
      },
      {
        type: '悬疑反转',
        how_it_is_written: '先设置停摆旧钟与“退信”的疑问，再在第三章以投递“渡口”回信完成温和反转。',
        quotes: ensure([q(2, '第二天清晨，她把信投进邮局门前的邮筒'), q(2, '雾还没有散，灯塔的光落在水面')]),
      },
    ],
    user_supplement_applied: false,
    userSupplement: '',
    stats: null,
    degraded: { map: false, reduce: false, blocksFailed: 0, quotesDropped: 0, entriesDropped: 0, embeddingFailed: false, sample: true },
    warnings: ['示例数据：由 POST /api/v1/demo/seed 生成，未调用任何模型；不代表真实分析结果。'],
    promptSources: {
      map: 'research/prompts/01-单书口味分析-分块抽取.md',
      reduce: 'research/prompts/02-单书口味分析-汇总.md',
      global: 'research/prompts/03-全局口味画像与一句话总结.md',
    },
    sampleMeta: { chapters: chapters.length, charCount: chapters.reduce((n, c) => n + stripWhitespace(c.content).length, 0) },
  };
  profile.stats = {
    blocks: 1, blocksOk: 1, blocksFailed: 0, blocksDegraded: 0,
    quotesTotal: countQuotes(profile), quotesKept: countQuotes(profile), quotesDropped: 0,
    entriesTotal: 0, entriesKept: 0, entriesDropped: 0,
    mapRetries: 0, reduceAttempts: 0, examples: 0, embedded: 0, sample: true,
  };
  return profile;
}

function countQuotes(profile) {
  let n = 0;
  for (const key of ['style', 'structure', 'content', 'avoids', 'plot_type_profiles']) {
    for (const e of profile[key] || []) n += (e.quotes || []).length;
  }
  return n;
}

/** 示例全局画像（03 结构，sample:true 由 GlobalTasteService.seedSample 强制写入）。 */
export function buildSampleGlobal() {
  return {
    summary: '你偏爱冷峻克制的叙事与短促留白的对白，喜欢用信物和光影推进的缓慢悬念。',
    style_prefs: [
      { pref: '克制留白，把情绪藏在景物与动作里', confidence: '中', books: 1 },
      { pref: '长短句交错、冷色意象收束段落', confidence: '低', books: 1 },
    ],
    plot_type_prefs: [
      { type: '克制留白', confidence: '中', books: 1 },
      { type: '悬疑反转', confidence: '低', books: 1 },
    ],
    content_prefs: [{ pref: '等待、迟到与体面的告别', confidence: '低', books: 1 }],
    avoids: [
      { type: '直白抒情', confidence: '中', books: 1 },
      { type: '激烈冲突', confidence: '低', books: 1 },
    ],
    diversity_note: '以上是默认偏好，不是硬性限制',
    sample_size_note: '示例数据：1 本示例书（样本较少，结论待更多书确认）',
  };
}

/**
 * 演示数据生成器（不调用任何模型）：创建/刷新示例书、示例档案、示例例句与示例全局画像。
 * 只在当前没有真实全局画像时写入示例全局画像（不覆盖真实「我的口味」）。
 */
export class DemoSeeder {
  constructor({ bookStore, importService, examplesStore, globalTaste, logger, now = () => new Date() }) {
    this.bookStore = bookStore;
    this.importService = importService;
    this.examplesStore = examplesStore;
    this.globalTaste = globalTaste;
    this.logger = logger;
    this.now = now;
  }

  /** 幂等：重复调用只刷新同一本示例书与示例数据，不会重复创建。 */
  async seed() {
    const analyzedAt = this.now().toISOString();
    const metas = await this.bookStore.list();
    let meta = metas.find((m) => m.sample && m.title === SAMPLE_TITLE) || null;
    let createdBook = false;
    if (!meta) {
      const imported = await this.importService.importBook({
        buffer: Buffer.from(buildSampleTxt(), 'utf8'),
        filename: `${SAMPLE_TITLE}.txt`,
        title: SAMPLE_TITLE,
        author: SAMPLE_AUTHOR,
      });
      meta = imported;
      createdBook = true;
    }
    const bookId = meta.id;
    await this.bookStore.updateMeta(bookId, { sample: true, status: 'analyzed' });
    const profile = buildSampleProfile(bookId, analyzedAt);
    await this.bookStore.saveProfile(bookId, profile);
    const metaForReport = { ...(await this.bookStore.getMeta(bookId)), chapterCount: SAMPLE_CHAPTERS.length, charCount: profile.sampleMeta.charCount };
    await this.bookStore.saveReport(bookId, buildReportMarkdown(profile, metaForReport));

    const docs = extractExamplesFromProfile(profile, metaForReport, { limit: 150 });
    const added = await this.examplesStore.replaceForBook(bookId, docs, { sample: true });
    await this.bookStore.saveVectorsManifest(bookId, {
      bookId,
      embeddingModel: null,
      dimensions: 0,
      count: 0,
      exampleIds: added.map((e) => e.id),
      attempted: false,
      skipped: 'sample',
      error: null,
      updatedAt: analyzedAt,
    });
    await this.bookStore.updateMeta(bookId, {
      status: 'analyzed',
      sample: true,
      analysis: { lastAnalyzedAt: analyzedAt, model: profile.model, overall: profile.overall, activeTaskId: null, lastError: null, degraded: false, globalUpdate: 'sample' },
    });

    const globalSeeded = await this.globalTaste.seedSample(buildSampleGlobal(), {
      books: [{ bookId, title: SAMPLE_TITLE, author: SAMPLE_AUTHOR, analyzedAt, sample: true }],
      warnings: ['示例全局画像：未调用模型，仅用于界面走查；分析真实书籍后会由 03 提示词重新生成。'],
    });
    this.logger?.info?.('演示数据已生成', { bookId, createdBook, globalSeeded, examples: added.length });
    return {
      sample: true,
      bookId,
      createdBook,
      globalSeeded,
      examples: added.length,
      profile: summarizeProfile(profile),
      note: globalSeeded
        ? '已生成示例书、示例口味档案、示例例句与示例「我的口味」；均标记 sample:true，未调用任何模型。'
        : '已生成/刷新示例书与示例例句；当前已有真实「我的口味」画像，未被示例数据覆盖。',
    };
  }
}
